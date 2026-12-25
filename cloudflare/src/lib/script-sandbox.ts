/**
 * 受限 JS 脚本沙箱（Cloudflare Workers 请求期禁止 eval / new Function）。
 *
 * 这里实现了一个极小的 JS 子集解释器：先词法/语法分析生成 AST，再在受控环境中求值。
 * 只暴露白名单内置对象，禁止 __proto__ / constructor / prototype / call 等危险成员，
 * 并通过步数与递归深度上限防止死循环。
 */

export type UserScriptKind = "filter" | "operator";

export type UserScriptRuntime = {
  arguments: Record<string, unknown>;
  options: Record<string, unknown>;
  targetPlatform: string;
  context: Record<string, unknown>;
  proxyUtils: object;
};

export class ScriptSandboxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptSandboxError";
  }
}

const MAX_CODE_LENGTH = 20 * 1024;
const MAX_STEPS = 400_000;
const MAX_DEPTH = 64;
const FORBIDDEN_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "caller",
  "callee",
  "call",
  "apply",
  "bind",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

/* ------------------------------ 词法分析 ------------------------------ */

type TokenType = "num" | "str" | "template" | "regex" | "ident" | "punct" | "eof";

type Token = {
  type: TokenType;
  value: string;
  quasis?: string[];
  exprs?: string[];
};

const PUNCTUATORS = [
  "===",
  "!==",
  "**=",
  "...",
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "?.",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**",
  "++",
  "--",
  "+",
  "-",
  "*",
  "/",
  "%",
  "=",
  "<",
  ">",
  "!",
  "?",
  ":",
  ".",
  ",",
  ";",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  "&",
  "|",
];

const REGEX_PREFIX_KEYWORDS = new Set(["return", "typeof", "case", "in", "of", "new", "delete", "void", "instanceof", "do", "else"]);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  const length = source.length;

  const previous = () => (tokens.length > 0 ? tokens[tokens.length - 1] : undefined);
  const regexAllowed = () => {
    const last = previous();
    if (!last) return true;
    if (last.type === "num" || last.type === "str" || last.type === "template" || last.type === "regex") return false;
    if (last.type === "ident") return REGEX_PREFIX_KEYWORDS.has(last.value);
    if (last.type === "punct") return last.value !== ")" && last.value !== "]" && last.value !== "}";
    return false;
  };

  while (index < length) {
    const char = source[index];
    if (char === " " || char === "\t" || char === "\r" || char === "\n") {
      index += 1;
      continue;
    }
    if (char === "/" && source[index + 1] === "/") {
      while (index < length && source[index] !== "\n") index += 1;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      if (end < 0) throw new ScriptSandboxError("脚本语法错误：注释没有闭合");
      index = end + 2;
      continue;
    }
    if (char === "`") {
      const template = scanTemplate(source, index);
      tokens.push({ type: "template", value: "", quasis: template.quasis, exprs: template.exprs });
      index = template.end;
      continue;
    }
    if (char === '"' || char === "'") {
      const string = scanString(source, index, char);
      tokens.push({ type: "str", value: string.value });
      index = string.end;
      continue;
    }
    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(source[index + 1] || ""))) {
      let end = index;
      while (end < length && /[0-9a-fA-FxXoObBeE._n+-]/.test(source[end])) {
        // 指数符号只在 e/E 后紧跟时才算数字的一部分
        if ((source[end] === "+" || source[end] === "-") && !/[eE]/.test(source[end - 1] || "")) break;
        end += 1;
      }
      tokens.push({ type: "num", value: source.slice(index, end) });
      index = end;
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      let end = index;
      while (end < length && /[A-Za-z0-9_$]/.test(source[end])) end += 1;
      tokens.push({ type: "ident", value: source.slice(index, end) });
      index = end;
      continue;
    }
    if (char === "/" && regexAllowed()) {
      const regex = scanRegex(source, index);
      tokens.push({ type: "regex", value: regex.value });
      index = regex.end;
      continue;
    }
    const punctuator = PUNCTUATORS.find((item) => source.startsWith(item, index));
    if (!punctuator) throw new ScriptSandboxError(`脚本语法错误：无法识别的字符 ${JSON.stringify(char)}`);
    tokens.push({ type: "punct", value: punctuator });
    index += punctuator.length;
  }

  tokens.push({ type: "eof", value: "" });
  return tokens;
}

function scanString(source: string, start: number, quote: string) {
  let index = start + 1;
  let raw = "";
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      raw += char + (source[index + 1] || "");
      index += 2;
      continue;
    }
    if (char === quote) return { value: decodeEscapes(raw), end: index + 1 };
    if (char === "\n") break;
    raw += char;
    index += 1;
  }
  throw new ScriptSandboxError("脚本语法错误：字符串没有闭合");
}

function scanRegex(source: string, start: number) {
  let index = start + 1;
  let inClass = false;
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) {
      let end = index + 1;
      while (end < source.length && /[a-z]/i.test(source[end])) end += 1;
      return { value: source.slice(start, end), end };
    } else if (char === "\n") break;
    index += 1;
  }
  throw new ScriptSandboxError("脚本语法错误：正则表达式没有闭合");
}

function scanTemplate(source: string, start: number) {
  const quasis: string[] = [];
  const exprs: string[] = [];
  let index = start + 1;
  let raw = "";
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      raw += char + (source[index + 1] || "");
      index += 2;
      continue;
    }
    if (char === "`") {
      quasis.push(decodeEscapes(raw));
      return { quasis, exprs, end: index + 1 };
    }
    if (char === "$" && source[index + 1] === "{") {
      quasis.push(decodeEscapes(raw));
      raw = "";
      const expression = scanTemplateExpression(source, index + 2);
      exprs.push(expression.value);
      index = expression.end;
      continue;
    }
    raw += char;
    index += 1;
  }
  throw new ScriptSandboxError("脚本语法错误：模板字符串没有闭合");
}

function scanTemplateExpression(source: string, start: number) {
  let index = start;
  let depth = 1;
  const begin = start;
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === '"' || char === "'") {
      index = scanString(source, index, char).end;
      continue;
    }
    if (char === "`") {
      index = scanTemplate(source, index).end;
      continue;
    }
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return { value: source.slice(begin, index), end: index + 1 };
    }
    index += 1;
  }
  throw new ScriptSandboxError("脚本语法错误：模板字符串表达式没有闭合");
}

function decodeEscapes(raw: string) {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_match, escape: string) => {
    switch (escape[0]) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "v":
        return "\v";
      case "0":
        return "\0";
      case "u":
      case "x":
        if (escape.startsWith("u{")) {
          const code = Number.parseInt(escape.slice(2, -1), 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : escape;
        }
        if (escape.length > 1) {
          const code = Number.parseInt(escape.slice(1), 16);
          return Number.isFinite(code) ? String.fromCharCode(code) : escape;
        }
        return "u";
      default:
        return escape;
    }
  });
}

/* ------------------------------ 语法分析 ------------------------------ */

type Node = { type: string; [key: string]: any };

type Parameter = { name: string; default?: Node };

const ASSIGN_OPERATORS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**="]);

class Parser {
  private tokens: Token[];
  private index = 0;

  constructor(source: string) {
    this.tokens = tokenize(source);
  }

  parseProgram(): Node[] {
    const body: Node[] = [];
    while (!this.atEnd()) body.push(this.parseStatement());
    return body;
  }

  private peek(offset = 0): Token {
    const index = Math.min(this.index + offset, this.tokens.length - 1);
    return this.tokens[index];
  }

  private next(): Token {
    const token = this.peek();
    if (token.type !== "eof") this.index += 1;
    return token;
  }

  private is(value: string, offset = 0): boolean {
    const token = this.peek(offset);
    return (token.type === "punct" || token.type === "ident") && token.value === value;
  }

  private eat(value: string): boolean {
    if (!this.is(value)) return false;
    this.index += 1;
    return true;
  }

  private expect(value: string): void {
    if (!this.eat(value)) throw new ScriptSandboxError(`脚本语法错误：期望 "${value}"，实际是 ${describeToken(this.peek())}`);
  }

  private atEnd(): boolean {
    return this.peek().type === "eof";
  }

  private parseStatement(): Node {
    const token = this.peek();
    if (token.type === "punct") {
      if (token.value === "{") return this.parseBlock();
      if (token.value === ";") {
        this.next();
        return { type: "EmptyStatement" };
      }
    }
    if (token.type === "ident") {
      if (token.value === "function") return this.parseFunctionDeclaration();
      if (token.value === "const" || token.value === "let" || token.value === "var") return this.parseVariableDeclaration();
      if (token.value === "return") {
        this.next();
        const argument = this.is(";") || this.is("}") || this.atEnd() ? null : this.parseExpression();
        this.eat(";");
        return { type: "ReturnStatement", argument };
      }
      if (token.value === "if") return this.parseIf();
      if (token.value === "for") return this.parseFor();
      if (token.value === "while") return this.parseWhile();
      if (token.value === "break") {
        this.next();
        this.eat(";");
        return { type: "BreakStatement" };
      }
      if (token.value === "continue") {
        this.next();
        this.eat(";");
        return { type: "ContinueStatement" };
      }
    }
    const expression = this.parseExpression();
    this.eat(";");
    return { type: "ExpressionStatement", expression };
  }

  private parseBlock(): Node {
    this.expect("{");
    const body: Node[] = [];
    while (!this.is("}")) {
      if (this.atEnd()) throw new ScriptSandboxError('脚本语法错误：缺少 "}"');
      body.push(this.parseStatement());
    }
    this.expect("}");
    return { type: "BlockStatement", body };
  }

  private parseFunctionDeclaration(): Node {
    this.expect("function");
    const name = this.next();
    if (name.type !== "ident") throw new ScriptSandboxError("脚本语法错误：函数需要有名字");
    const params = this.parseParameters();
    const body = this.parseBlock();
    return { type: "FunctionDeclaration", name: name.value, params, body };
  }

  private parseParameters(): Parameter[] {
    this.expect("(");
    const params: Parameter[] = [];
    while (!this.is(")")) {
      if (this.atEnd()) throw new ScriptSandboxError('脚本语法错误：缺少 ")"');
      if (this.is("...")) {
        this.next();
        const rest = this.next();
        if (rest.type !== "ident") throw new ScriptSandboxError("脚本语法错误：剩余参数必须是变量名");
        params.push({ name: rest.value });
      } else {
        const token = this.next();
        if (token.type !== "ident") throw new ScriptSandboxError("脚本语法错误：函数参数必须是变量名");
        const parameter: Parameter = { name: token.value };
        if (this.eat("=")) parameter.default = this.parseAssignment();
        params.push(parameter);
      }
      if (!this.eat(",")) break;
    }
    this.expect(")");
    return params;
  }

  private parseVariableDeclaration(consumeSemicolon = true): Node {
    const kind = this.next().value;
    const declarations: Array<{ pattern: Node; init: Node | null }> = [];
    do {
      const pattern = this.parsePattern();
      const init = this.eat("=") ? this.parseAssignment() : null;
      declarations.push({ pattern, init });
    } while (this.eat(","));
    if (consumeSemicolon) this.eat(";");
    return { type: "VariableDeclaration", kind, declarations };
  }

  private parsePattern(): Node {
    const token = this.peek();
    if (token.type === "punct" && token.value === "{") {
      this.next();
      const properties: Array<{ key: string; value: Node; default?: Node }> = [];
      while (!this.is("}")) {
        if (this.is("...")) {
          this.next();
          const rest = this.next();
          if (rest.type !== "ident") throw new ScriptSandboxError("脚本语法错误：解构剩余项必须是变量名");
          properties.push({ key: "", value: { type: "RestElement", name: rest.value } });
          break;
        }
        const keyToken = this.next();
        if (keyToken.type !== "ident" && keyToken.type !== "str" && keyToken.type !== "num") {
          throw new ScriptSandboxError("脚本语法错误：对象解构的键无效");
        }
        let value: Node = { type: "Identifier", name: keyToken.value };
        if (this.eat(":")) value = this.parsePattern();
        const entry: { key: string; value: Node; default?: Node } = { key: keyToken.value, value };
        if (this.eat("=")) entry.default = this.parseAssignment();
        properties.push(entry);
        if (!this.eat(",")) break;
      }
      this.expect("}");
      return { type: "ObjectPattern", properties };
    }
    if (token.type === "punct" && token.value === "[") {
      this.next();
      const elements: Array<{ value: Node; default?: Node }> = [];
      while (!this.is("]")) {
        const value = this.parsePattern();
        const entry: { value: Node; default?: Node } = { value };
        if (this.eat("=")) entry.default = this.parseAssignment();
        elements.push(entry);
        if (!this.eat(",")) break;
      }
      this.expect("]");
      return { type: "ArrayPattern", elements };
    }
    if (token.type !== "ident") throw new ScriptSandboxError("脚本语法错误：需要变量名");
    this.next();
    return { type: "Identifier", name: token.value };
  }

  private parseIf(): Node {
    this.expect("if");
    this.expect("(");
    const test = this.parseExpression();
    this.expect(")");
    const consequent = this.parseStatement();
    const alternate = this.eat("else") ? this.parseStatement() : null;
    return { type: "IfStatement", test, consequent, alternate };
  }

  private parseWhile(): Node {
    this.expect("while");
    this.expect("(");
    const test = this.parseExpression();
    this.expect(")");
    return { type: "WhileStatement", test, body: this.parseStatement() };
  }

  private parseFor(): Node {
    this.expect("for");
    this.expect("(");
    let init: Node | null = null;
    if (this.is("const") || this.is("let") || this.is("var")) {
      init = this.parseVariableDeclaration(false);
    } else if (!this.is(";")) {
      init = { type: "ExpressionStatement", expression: this.parseExpression() };
    }
    if (init && this.is("of")) {
      this.next();
      const right = this.parseExpression();
      this.expect(")");
      const body = this.parseStatement();
      const declaration = init.type === "VariableDeclaration" ? init.declarations[0] : null;
      return {
        type: "ForOfStatement",
        pattern: declaration ? declaration.pattern : { type: "AssignTarget", expression: (init as any).expression },
        right,
        body,
      };
    }
    this.expect(";");
    const test = this.is(";") ? null : this.parseExpression();
    this.expect(";");
    const update = this.is(")") ? null : this.parseExpression();
    this.expect(")");
    return { type: "ForStatement", init, test, update, body: this.parseStatement() };
  }

  private parseExpression(): Node {
    return this.parseAssignment();
  }

  private parseAssignment(): Node {
    const arrow = this.tryParseArrow();
    if (arrow) return arrow;
    const left = this.parseConditional();
    const token = this.peek();
    if (token.type === "punct" && ASSIGN_OPERATORS.has(token.value)) {
      this.next();
      return { type: "AssignmentExpression", operator: token.value, left, right: this.parseAssignment() };
    }
    return left;
  }

  private tryParseArrow(): Node | null {
    const start = this.index;
    if (this.peek().type === "ident" && this.is("=>", 1)) {
      const name = this.next().value;
      this.expect("=>");
      return this.finishArrow([{ name }]);
    }
    if (!this.is("(")) return null;
    let params: Parameter[] | null = null;
    try {
      const parsed = this.parseParameters();
      if (this.is("=>")) {
        this.next();
        params = parsed;
      }
    } catch (error) {
      if (!(error instanceof ScriptSandboxError)) throw error;
    }
    if (!params) {
      this.index = start;
      return null;
    }
    return this.finishArrow(params);
  }

  private finishArrow(params: Parameter[]): Node {
    if (this.is("{")) return { type: "ArrowFunction", params, body: this.parseBlock(), expressionBody: false };
    return { type: "ArrowFunction", params, body: this.parseAssignment(), expressionBody: true };
  }

  private parseConditional(): Node {
    const test = this.parseLogicalOr();
    if (!this.is("?")) return test;
    this.next();
    const consequent = this.parseAssignment();
    this.expect(":");
    const alternate = this.parseAssignment();
    return { type: "ConditionalExpression", test, consequent, alternate };
  }

  private parseLogicalOr(): Node {
    let left = this.parseLogicalAnd();
    while (this.is("||") || this.is("??")) {
      const operator = this.next().value;
      left = { type: "LogicalExpression", operator, left, right: this.parseLogicalAnd() };
    }
    return left;
  }

  private parseLogicalAnd(): Node {
    let left = this.parseEquality();
    while (this.is("&&")) {
      this.next();
      left = { type: "LogicalExpression", operator: "&&", left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): Node {
    let left = this.parseRelational();
    while (this.is("===") || this.is("!==") || this.is("==") || this.is("!=")) {
      const operator = this.next().value;
      left = { type: "BinaryExpression", operator, left, right: this.parseRelational() };
    }
    return left;
  }

  private parseRelational(): Node {
    let left = this.parseAdditive();
    while (this.is("<") || this.is(">") || this.is("<=") || this.is(">=")) {
      const operator = this.next().value;
      left = { type: "BinaryExpression", operator, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): Node {
    let left = this.parseMultiplicative();
    while (this.is("+") || this.is("-")) {
      const operator = this.next().value;
      left = { type: "BinaryExpression", operator, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): Node {
    let left = this.parseUnary();
    while (this.is("*") || this.is("/") || this.is("%")) {
      const operator = this.next().value;
      left = { type: "BinaryExpression", operator, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Node {
    if (this.is("!") || this.is("-") || this.is("+")) {
      const operator = this.next().value;
      return { type: "UnaryExpression", operator, argument: this.parseUnary() };
    }
    if (this.is("typeof") || this.is("void")) {
      const operator = this.next().value;
      return { type: "UnaryExpression", operator, argument: this.parseUnary() };
    }
    return this.parseCallMember();
  }

  private parseCallMember(): Node {
    let node = this.parsePrimary();
    for (;;) {
      if (this.is("?.")) {
        this.next();
        if (this.is("(")) {
          node = { type: "CallExpression", callee: node, arguments: this.parseArguments(), optional: true };
        } else if (this.is("[")) {
          this.next();
          const property = this.parseExpression();
          this.expect("]");
          node = { type: "MemberExpression", object: node, property, computed: true, optional: true };
        } else {
          const property = this.next();
          if (property.type !== "ident") throw new ScriptSandboxError("脚本语法错误：可选链后需要属性名");
          node = { type: "MemberExpression", object: node, property: { type: "Literal", value: property.value }, computed: false, optional: true };
        }
        continue;
      }
      if (this.is(".")) {
        this.next();
        const property = this.next();
        if (property.type !== "ident" && property.type !== "num") throw new ScriptSandboxError("脚本语法错误：属性名无效");
        node = { type: "MemberExpression", object: node, property: { type: "Literal", value: property.value }, computed: false, optional: false };
        continue;
      }
      if (this.is("[")) {
        this.next();
        const property = this.parseExpression();
        this.expect("]");
        node = { type: "MemberExpression", object: node, property, computed: true, optional: false };
        continue;
      }
      if (this.is("(")) {
        node = { type: "CallExpression", callee: node, arguments: this.parseArguments(), optional: false };
        continue;
      }
      break;
    }
    return node;
  }

  private parseArguments(): Node[] {
    this.expect("(");
    const args: Node[] = [];
    while (!this.is(")")) {
      if (this.is("...")) {
        this.next();
        args.push({ type: "SpreadElement", argument: this.parseAssignment() });
      } else {
        args.push(this.parseAssignment());
      }
      if (!this.eat(",")) break;
    }
    this.expect(")");
    return args;
  }

  private parsePrimary(): Node {
    const token = this.next();
    if (token.type === "num") return { type: "Literal", value: parseNumericLiteral(token.value) };
    if (token.type === "str") return { type: "Literal", value: token.value };
    if (token.type === "regex") {
      const lastSlash = token.value.lastIndexOf("/");
      return {
        type: "RegExpLiteral",
        pattern: token.value.slice(1, lastSlash),
        flags: token.value.slice(lastSlash + 1),
      };
    }
    if (token.type === "template") {
      return {
        type: "TemplateLiteral",
        quasis: token.quasis || [],
        expressions: (token.exprs || []).map((expression) => new Parser(expression).parseExpression()),
      };
    }
    if (token.type === "ident") {
      if (token.value === "true") return { type: "Literal", value: true };
      if (token.value === "false") return { type: "Literal", value: false };
      if (token.value === "null") return { type: "Literal", value: null };
      if (token.value === "undefined") return { type: "Literal", value: undefined };
      if (token.value === "NaN") return { type: "Literal", value: Number.NaN };
      if (token.value === "Infinity") return { type: "Literal", value: Number.POSITIVE_INFINITY };
      if (token.value === "function") {
        const name = this.peek().type === "ident" ? this.next().value : "";
        const params = this.parseParameters();
        return { type: "FunctionExpression", name, params, body: this.parseBlock() };
      }
      if (token.value === "new") {
        const target = this.parseNewTarget();
        return { type: "NewExpression", callee: target.callee, arguments: target.arguments };
      }
      return { type: "Identifier", name: token.value };
    }
    if (token.type === "punct" && token.value === "(") {
      const expression = this.parseExpression();
      this.expect(")");
      return expression;
    }
    if (token.type === "punct" && token.value === "[") {
      const elements: Node[] = [];
      while (!this.is("]")) {
        if (this.is(",")) {
          this.next();
          continue;
        }
        if (this.is("...")) {
          this.next();
          elements.push({ type: "SpreadElement", argument: this.parseAssignment() });
        } else {
          elements.push(this.parseAssignment());
        }
        if (!this.eat(",")) break;
      }
      this.expect("]");
      return { type: "ArrayExpression", elements };
    }
    if (token.type === "punct" && token.value === "{") {
      const properties: Array<{ key: string; spread?: boolean; value: Node }> = [];
      while (!this.is("}")) {
        if (this.is("...")) {
          this.next();
          properties.push({ key: "", spread: true, value: this.parseAssignment() });
        } else {
          const keyToken = this.next();
          if (keyToken.type !== "ident" && keyToken.type !== "str" && keyToken.type !== "num") {
            throw new ScriptSandboxError("脚本语法错误：对象字面量的键无效");
          }
          if (this.eat(":")) {
            properties.push({ key: keyToken.value, value: this.parseAssignment() });
          } else {
            properties.push({ key: keyToken.value, value: { type: "Identifier", name: keyToken.value } });
          }
        }
        if (!this.eat(",")) break;
      }
      this.expect("}");
      return { type: "ObjectExpression", properties };
    }
    throw new ScriptSandboxError(`脚本语法错误：无法解析 ${describeToken(token)}`);
  }

  private parseCallMemberTarget(): Node {
    const token = this.next();
    if (token.type !== "ident") throw new ScriptSandboxError("脚本语法错误：new 后需要构造函数名");
    let node: Node = { type: "Identifier", name: token.value };
    for (;;) {
      if (this.is(".")) {
        this.next();
        const property = this.next();
        if (property.type !== "ident") throw new ScriptSandboxError("脚本语法错误：属性名无效");
        node = { type: "MemberExpression", object: node, property: { type: "Literal", value: property.value }, computed: false, optional: false };
        continue;
      }
      break;
    }
    return node;
  }

  private parseNewTarget(): { callee: Node; arguments: Node[] } {
    const callee = this.parseCallMemberTarget();
    const args = this.is("(") ? this.parseArguments() : [];
    return { callee, arguments: args };
  }
}

function parseNumericLiteral(value: string): number {
  const normalized = value.replace(/_/g, "").replace(/n$/, "");
  const parsed = Number(normalized);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/* ------------------------------ 求值环境 ------------------------------ */

class ReturnSignal {
  constructor(public value: unknown) {}
}

class BreakSignal {
  readonly signal = "break";
}
class ContinueSignal {
  readonly signal = "continue";
}

class Closure {
  constructor(
    public node: Node,
    public scope: Scope,
  ) {}
}

class Scope {
  private vars = new Map<string, unknown>();

  constructor(public parent: Scope | null) {}

  has(name: string): boolean {
    return this.vars.has(name) || Boolean(this.parent?.has(name));
  }

  get(name: string): unknown {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name);
    throw new ScriptSandboxError(`脚本错误：未定义的变量 ${name}`);
  }

  declare(name: string, value: unknown) {
    this.vars.set(name, value);
  }

  assign(name: string, value: unknown) {
    if (this.vars.has(name) || !this.parent) {
      this.vars.set(name, value);
      return;
    }
    this.parent.assign(name, value);
  }
}

const ARRAY_READ_METHODS = new Set([
  "at",
  "concat",
  "every",
  "filter",
  "find",
  "findIndex",
  "flat",
  "flatMap",
  "forEach",
  "includes",
  "indexOf",
  "join",
  "keys",
  "lastIndexOf",
  "map",
  "reduce",
  "reduceRight",
  "reverse",
  "slice",
  "some",
  "sort",
  "toString",
  "values",
]);

const ARRAY_WRITE_METHODS = new Set(["pop", "push", "shift", "splice", "unshift", "fill"]);

const STRING_METHODS = new Set([
  "at",
  "charAt",
  "charCodeAt",
  "codePointAt",
  "concat",
  "endsWith",
  "includes",
  "indexOf",
  "lastIndexOf",
  "match",
  "matchAll",
  "normalize",
  "padEnd",
  "padStart",
  "repeat",
  "replace",
  "replaceAll",
  "search",
  "slice",
  "split",
  "startsWith",
  "substring",
  "toString",
  "toLowerCase",
  "toUpperCase",
  "trim",
  "trimEnd",
  "trimStart",
  "valueOf",
]);

const NUMBER_METHODS = new Set(["toFixed", "toLocaleString", "toPrecision", "toString", "valueOf"]);
const DATE_METHODS = new Set(["getDate", "getDay", "getFullYear", "getHours", "getMilliseconds", "getMinutes", "getMonth", "getSeconds", "getTime", "toISOString", "toLocaleDateString", "toLocaleString", "valueOf"]);
const REGEXP_METHODS = new Set(["exec", "test"]);
const ALLOWED_CONSTRUCTORS = new Set<unknown>([Date, RegExp, Array, Object, String, Number, Boolean, Error]);

function createGlobals(runtime: UserScriptRuntime, logs: string[]): Scope {
  const scope = new Scope(null);
  const define = (name: string, value: unknown) => scope.declare(name, value);

  define("$arguments", runtime.arguments);
  define("$options", runtime.options);
  define("$substore", { env: "Cloudflare" });
  define("targetPlatform", runtime.targetPlatform);
  define("context", runtime.context);
  define("ProxyUtils", runtime.proxyUtils);

  define("Math", {
    E: Math.E,
    LN2: Math.LN2,
    LN10: Math.LN10,
    LOG2E: Math.LOG2E,
    LOG10E: Math.LOG10E,
    PI: Math.PI,
    SQRT1_2: Math.SQRT1_2,
    SQRT2: Math.SQRT2,
    abs: Math.abs,
    ceil: Math.ceil,
    cbrt: Math.cbrt,
    exp: Math.exp,
    floor: Math.floor,
    hypot: Math.hypot,
    log: Math.log,
    log10: Math.log10,
    log2: Math.log2,
    max: Math.max,
    min: Math.min,
    pow: Math.pow,
    random: Math.random,
    round: Math.round,
    sign: Math.sign,
    sqrt: Math.sqrt,
    trunc: Math.trunc,
  });
  define("JSON", { parse: JSON.parse, stringify: JSON.stringify });
  define("Object", {
    assign: Object.assign,
    entries: Object.entries,
    fromEntries: Object.fromEntries,
    hasOwn: Object.hasOwn,
    keys: Object.keys,
    values: Object.values,
  });
  define("Array", {
    from: Array.from,
    isArray: Array.isArray,
    of: Array.of,
  });
  define("String", String);
  define("Number", Number);
  define("Boolean", Boolean);
  define("Date", Date);
  define("RegExp", RegExp);
  define("Error", Error);
  define("parseInt", Number.parseInt);
  define("parseFloat", Number.parseFloat);
  define("isNaN", Number.isNaN);
  define("isFinite", Number.isFinite);
  define("encodeURIComponent", encodeURIComponent);
  define("decodeURIComponent", decodeURIComponent);
  define("encodeURI", encodeURI);
  define("decodeURI", decodeURI);
  define("console", {
    log: (...args: unknown[]) => {
      if (logs.length < 200) logs.push(args.map((value) => formatLogValue(value)).join(" "));
    },
  });

  return scope;
}

function formatLogValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Closure) return "[function]";
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/* ------------------------------ 解释执行 ------------------------------ */

class Interpreter {
  private steps = 0;
  private depth = 0;
  private logs: string[] = [];
  private globals: Scope;

  constructor(runtime: UserScriptRuntime) {
    this.globals = createGlobals(runtime, this.logs);
  }

  run(program: Node[], kind: UserScriptKind, proxies: unknown[]): unknown {
    const scope = new Scope(this.globals);
    for (const statement of program) {
      if (statement.type === "FunctionDeclaration") scope.declare(statement.name, new Closure(statement, scope));
    }
    for (const statement of program) this.evaluateStatement(statement, scope);
    if (!scope.has(kind)) throw new ScriptSandboxError(`脚本错误：没有定义 ${kind} 函数`);
    const entry = scope.get(kind);
    this.tick();
    return this.callValue(entry, [proxies], undefined);
  }

  private tick() {
    this.steps += 1;
    if (this.steps > MAX_STEPS) throw new ScriptSandboxError("脚本执行超时：超过最大执行步数（可能存在死循环）");
  }

  private evaluateStatement(node: Node, scope: Scope): void {
    this.tick();
    switch (node.type) {
      case "EmptyStatement":
        return;
      case "ExpressionStatement":
        this.evaluate(node.expression, scope);
        return;
      case "VariableDeclaration":
        for (const declaration of node.declarations) {
          const value = declaration.init ? this.evaluate(declaration.init, scope) : undefined;
          this.assignPattern(declaration.pattern, value, scope, true);
        }
        return;
      case "FunctionDeclaration":
        if (!scope.has(node.name)) scope.declare(node.name, new Closure(node, scope));
        return;
      case "ReturnStatement":
        throw new ReturnSignal(node.argument ? this.evaluate(node.argument, scope) : undefined);
      case "IfStatement":
        if (this.evaluate(node.test, scope)) this.evaluateStatement(node.consequent, scope);
        else if (node.alternate) this.evaluateStatement(node.alternate, scope);
        return;
      case "BlockStatement": {
        const inner = new Scope(scope);
        for (const statement of node.body) this.evaluateStatement(statement, inner);
        return;
      }
      case "WhileStatement": {
        const inner = new Scope(scope);
        while (this.evaluate(node.test, inner)) {
          this.tick();
          try {
            this.evaluateStatement(node.body, inner);
          } catch (error) {
            if (error instanceof BreakSignal) break;
            if (error instanceof ContinueSignal) continue;
            throw error;
          }
        }
        return;
      }
      case "ForStatement": {
        const inner = new Scope(scope);
        if (node.init) this.evaluateStatement(node.init, inner);
        while (!node.test || this.evaluate(node.test, inner)) {
          this.tick();
          try {
            this.evaluateStatement(node.body, inner);
          } catch (error) {
            if (error instanceof BreakSignal) break;
            if (error instanceof ContinueSignal) {
              // 继续执行 update
            } else {
              throw error;
            }
          }
          if (node.update) this.evaluate(node.update, inner);
        }
        return;
      }
      case "ForOfStatement": {
        const source = this.evaluate(node.right, scope);
        const list: unknown[] = Array.isArray(source)
          ? source
          : typeof source === "string"
            ? Array.from(source)
            : source && typeof source === "object"
              ? Object.values(source as Record<string, unknown>)
              : [];
        const inner = new Scope(scope);
        for (const item of list) {
          this.tick();
          this.assignPattern(node.pattern, item, inner, true);
          try {
            this.evaluateStatement(node.body, inner);
          } catch (error) {
            if (error instanceof BreakSignal) break;
            if (error instanceof ContinueSignal) continue;
            throw error;
          }
        }
        return;
      }
      case "BreakStatement":
        throw new BreakSignal();
      case "ContinueStatement":
        throw new ContinueSignal();
      default:
        throw new ScriptSandboxError(`脚本错误：不支持的语句 ${node.type}`);
    }
  }

  private assignPattern(pattern: Node, value: unknown, scope: Scope, declare: boolean): void {
    if (pattern.type === "Identifier") {
      if (declare) scope.declare(pattern.name, value);
      else scope.assign(pattern.name, value);
      return;
    }
    if (pattern.type === "ObjectPattern") {
      const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
      const used = new Set<string>();
      for (const property of pattern.properties) {
        if (property.value.type === "RestElement") {
          const rest: Record<string, unknown> = {};
          for (const [key, item] of Object.entries(source)) {
            if (!used.has(key) && !FORBIDDEN_KEYS.has(key)) rest[key] = item;
          }
          this.assignPattern({ type: "Identifier", name: property.value.name }, rest, scope, declare);
          continue;
        }
        used.add(property.key);
        let item = this.getMember(source, property.key);
        if (item === undefined && property.default) item = this.evaluate(property.default, scope);
        this.assignPattern(property.value, item, scope, declare);
      }
      return;
    }
    if (pattern.type === "ArrayPattern") {
      const list = Array.isArray(value) ? value : [];
      pattern.elements.forEach((element: { value: Node; default?: Node }, index: number) => {
        let item = list[index];
        if (item === undefined && element.default) item = this.evaluate(element.default, scope);
        this.assignPattern(element.value, item, scope, declare);
      });
      return;
    }
    if (pattern.type === "AssignTarget") {
      this.assignTarget(pattern.expression, value, scope);
      return;
    }
    throw new ScriptSandboxError(`脚本错误：不支持的赋值目标 ${pattern.type}`);
  }

  private assignTarget(target: Node, value: unknown, scope: Scope): void {
    if (target.type === "Identifier") {
      scope.assign(target.name, value);
      return;
    }
    if (target.type === "MemberExpression") {
      const object = this.evaluate(target.object, scope);
      const key = target.computed ? this.evaluate(target.property, scope) : target.property.value;
      this.setMember(object, key, value);
      return;
    }
    throw new ScriptSandboxError(`脚本错误：不支持的赋值目标 ${target.type}`);
  }

  evaluate(node: Node, scope: Scope): unknown {
    this.tick();
    switch (node.type) {
      case "Literal":
        return node.value;
      case "Identifier":
        if (node.name === "undefined") return undefined;
        return scope.get(node.name);
      case "TemplateLiteral": {
        let output = node.quasis[0] ?? "";
        node.expressions.forEach((expression: Node, index: number) => {
          output += `${formatValue(this.evaluate(expression, scope))}${node.quasis[index + 1] ?? ""}`;
        });
        return output;
      }
      case "RegExpLiteral":
        return new RegExp(node.pattern, node.flags);
      case "ArrayExpression": {
        const output: unknown[] = [];
        for (const element of node.elements) {
          if (element.type === "SpreadElement") output.push(...this.toArray(this.evaluate(element.argument, scope)));
          else output.push(this.evaluate(element, scope));
        }
        return output;
      }
      case "ObjectExpression": {
        const output: Record<string, unknown> = {};
        for (const property of node.properties) {
          if (property.spread) {
            const source = this.evaluate(property.value, scope);
            if (source && typeof source === "object") {
              for (const [key, item] of Object.entries(source as Record<string, unknown>)) {
                if (!FORBIDDEN_KEYS.has(key)) output[key] = item;
              }
            }
            continue;
          }
          if (FORBIDDEN_KEYS.has(property.key)) continue;
          output[property.key] = this.evaluate(property.value, scope);
        }
        return output;
      }
      case "MemberExpression": {
        const object = this.evaluate(node.object, scope);
        if (object === null || object === undefined) {
          if (node.optional) return undefined;
          throw new ScriptSandboxError("脚本错误：读取了空值的属性，请先用可选链 ?. 判断");
        }
        const key = node.computed ? this.evaluate(node.property, scope) : node.property.value;
        return this.getMember(object, key);
      }
      case "CallExpression": {
        const callee = this.evaluate(node.callee, scope);
        if ((callee === null || callee === undefined) && node.optional) return undefined;
        return this.callValue(callee, this.evaluateArguments(node.arguments, scope), undefined);
      }
      case "NewExpression": {
        const callee = this.evaluate(node.callee, scope);
        const args = this.evaluateArguments(node.arguments, scope);
        this.tick();
        if (typeof callee !== "function" || !ALLOWED_CONSTRUCTORS.has(callee)) {
          throw new ScriptSandboxError("脚本错误：只允许 new Date / RegExp / Array / Object / String / Number / Boolean / Error");
        }
        return Reflect.construct(callee, args);
      }
      case "UnaryExpression": {
        if (node.operator === "typeof") {
          const value = this.evaluate(node.argument, scope);
          if (value instanceof Closure || typeof value === "function") return "function";
          return value === null ? "object" : typeof value;
        }
        if (node.operator === "void") {
          this.evaluate(node.argument, scope);
          return undefined;
        }
        const value = this.evaluate(node.argument, scope);
        if (node.operator === "!") return !value;
        if (node.operator === "-") return -Number(value);
        return Number(value);
      }
      case "BinaryExpression": {
        const left = this.evaluate(node.left, scope);
        const right = this.evaluate(node.right, scope);
        return this.applyBinary(node.operator, left, right);
      }
      case "LogicalExpression": {
        const left = this.evaluate(node.left, scope);
        if (node.operator === "&&") return left ? this.evaluate(node.right, scope) : left;
        if (node.operator === "||") return left ? left : this.evaluate(node.right, scope);
        return left === null || left === undefined ? this.evaluate(node.right, scope) : left;
      }
      case "ConditionalExpression":
        return this.evaluate(node.test, scope) ? this.evaluate(node.consequent, scope) : this.evaluate(node.alternate, scope);
      case "AssignmentExpression": {
        const value =
          node.operator === "="
            ? this.evaluate(node.right, scope)
            : this.applyBinary(node.operator.slice(0, -1), this.evaluate(node.left, scope), this.evaluate(node.right, scope));
        this.assignTarget(node.left, value, scope);
        return value;
      }
      case "ArrowFunction":
      case "FunctionExpression":
        return new Closure(node, scope);
      default:
        throw new ScriptSandboxError(`脚本错误：不支持的表达式 ${node.type}`);
    }
  }

  private evaluateArguments(nodes: Node[], scope: Scope): unknown[] {
    const args: unknown[] = [];
    for (const node of nodes) {
      if (node.type === "SpreadElement") args.push(...this.toArray(this.evaluate(node.argument, scope)));
      else args.push(this.evaluate(node, scope));
    }
    return args;
  }

  private toArray(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") return Array.from(value);
    if (value && typeof value === "object") return Object.values(value as Record<string, unknown>);
    return [];
  }

  private applyBinary(operator: string, left: unknown, right: unknown): unknown {
    switch (operator) {
      case "+":
        return typeof left === "number" && typeof right === "number" ? left + right : formatValue(left) + formatValue(right);
      case "-":
        return Number(left) - Number(right);
      case "*":
        return Number(left) * Number(right);
      case "/":
        return Number(left) / Number(right);
      case "%":
        return Number(left) % Number(right);
      case "**":
        return Number(left) ** Number(right);
      case "===":
        return left === right;
      case "!==":
        return left !== right;
      case "==":
        return left === right || formatValue(left) === formatValue(right);
      case "!=":
        return !(left === right || formatValue(left) === formatValue(right));
      case "<":
        return Number(left) < Number(right);
      case ">":
        return Number(left) > Number(right);
      case "<=":
        return Number(left) <= Number(right);
      case ">=":
        return Number(left) >= Number(right);
      default:
        throw new ScriptSandboxError(`脚本错误：不支持的运算符 ${operator}`);
    }
  }

  private callValue(fn: unknown, args: unknown[], thisArg: unknown): unknown {
    this.tick();
    if (fn instanceof Closure) return this.invoke(fn, args);
    if (typeof fn === "function") return fn.apply(thisArg, args);
    throw new ScriptSandboxError("脚本错误：尝试调用非函数值");
  }

  private invoke(closure: Closure, args: unknown[]): unknown {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) {
      this.depth -= 1;
      throw new ScriptSandboxError("脚本错误：函数递归层级过深");
    }
    try {
      const node = closure.node;
      const scope = new Scope(closure.scope);
      for (let index = 0; index < node.params.length; index += 1) {
        const parameter = node.params[index] as Parameter;
        let value = args[index];
        if (value === undefined && parameter.default) value = this.evaluate(parameter.default, scope);
        scope.declare(parameter.name, value);
      }
      if (node.type === "ArrowFunction" && node.expressionBody) return this.evaluate(node.body, scope);
      try {
        for (const statement of node.body.body) this.evaluateStatement(statement, scope);
      } catch (error) {
        if (error instanceof ReturnSignal) return error.value;
        throw error;
      }
      return undefined;
    } finally {
      this.depth -= 1;
    }
  }

  private getMember(target: unknown, key: unknown): unknown {
    const name = typeof key === "number" ? String(key) : String(key ?? "");
    if (target === null || target === undefined) throw new ScriptSandboxError(`脚本错误：无法读取属性 ${name}`);
    if (FORBIDDEN_KEYS.has(name)) throw new ScriptSandboxError(`脚本错误：禁止访问属性 ${name}`);
    if (target instanceof Closure) throw new ScriptSandboxError(`脚本错误：禁止读取函数属性 ${name}`);

    if (Array.isArray(target)) {
      if (name === "length") return target.length;
      if (/^\d+$/.test(name)) return target[Number(name)];
      return this.arrayMethod(target, name);
    }
    if (typeof target === "string") {
      if (name === "length") return target.length;
      if (/^\d+$/.test(name)) return target[Number(name)];
      return this.stringMethod(target, name);
    }
    if (typeof target === "number") {
      return NUMBER_METHODS.has(name) ? (target as any)[name].bind(target) : undefined;
    }
    if (target instanceof Date) {
      return DATE_METHODS.has(name) ? (target as any)[name].bind(target) : undefined;
    }
    if (target instanceof RegExp) {
      if (name === "source") return target.source;
      if (name === "flags") return target.flags;
      if (name === "global") return target.global;
      if (name === "ignoreCase") return target.ignoreCase;
      if (REGEXP_METHODS.has(name)) {
        return (...args: unknown[]) => (name === "test" ? target.test(String(args[0] ?? "")) : target.exec(String(args[0] ?? "")));
      }
      return undefined;
    }
    if (typeof target === "function") {
      return Object.hasOwn(target, name) ? (target as any)[name] : undefined;
    }
    if (typeof target === "object") {
      return Object.hasOwn(target, name) ? (target as Record<string, unknown>)[name] : undefined;
    }
    return undefined;
  }

  private setMember(target: unknown, key: unknown, value: unknown): void {
    const name = String(key ?? "");
    if (FORBIDDEN_KEYS.has(name)) throw new ScriptSandboxError(`脚本错误：禁止写入属性 ${name}`);
    if (Array.isArray(target)) {
      if (name === "length") {
        target.length = Number(value) || 0;
        return;
      }
      if (/^\d+$/.test(name)) {
        target[Number(name)] = value;
        return;
      }
      throw new ScriptSandboxError(`脚本错误：不能给数组设置属性 ${name}`);
    }
    if (target && typeof target === "object") {
      (target as Record<string, unknown>)[name] = value;
      return;
    }
    throw new ScriptSandboxError(`脚本错误：无法写入属性 ${name}`);
  }

  private arrayMethod(target: unknown[], name: string): unknown {
    if (ARRAY_WRITE_METHODS.has(name)) {
      return (...args: unknown[]) => (target as any)[name](...args);
    }
    if (name === "sort") {
      return (comparator?: unknown) => {
        if (comparator instanceof Closure || typeof comparator === "function") {
          // oxlint-disable-next-line unicorn/no-array-sort -- 沙箱需要与 JS 一致的原地排序语义
          return target.sort((left, right) => Number(this.callValue(comparator, [left, right], undefined)));
        }
        // oxlint-disable-next-line unicorn/no-array-sort, typescript/require-array-sort-compare -- 默认按字符串排序
        return target.sort();
      };
    }
    if (!ARRAY_READ_METHODS.has(name)) return undefined;
    if (name === "reduce" || name === "reduceRight") {
      return (...args: unknown[]) => {
        const callback = args[0];
        const wrapped = (accumulator: unknown, value: unknown, index: number, array: unknown[]) =>
          this.callValue(callback, [accumulator, value, index, array], undefined);
        return (target as any)[name](wrapped, ...args.slice(1));
      };
    }
    return (...args: unknown[]) => {
      const callback = args[0];
      if (callback instanceof Closure || typeof callback === "function") {
        const wrapped = (value: unknown, index: number, array: unknown[]) => this.callValue(callback, [value, index, array], undefined);
        return (target as any)[name](wrapped, ...args.slice(1));
      }
      return (target as any)[name](...args);
    };
  }

  private stringMethod(target: string, name: string): unknown {
    if (!STRING_METHODS.has(name)) return undefined;
    if (name === "replace" || name === "replaceAll") {
      return (...args: unknown[]) => {
        const replacement = args[1];
        if (replacement instanceof Closure || typeof replacement === "function") {
          const wrapped = (match: string, ...rest: unknown[]) => this.callValue(replacement, [match, ...rest], undefined);
          return (target as any)[name](args[0], wrapped);
        }
        return (target as any)[name](...args);
      };
    }
    if (name === "matchAll") {
      return (...args: unknown[]) => {
        const result = (target as any).matchAll(...args);
        return [...result];
      };
    }
    return (...args: unknown[]) => (target as any)[name](...args);
  }
}

function formatValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => formatValue(item)).join(",");
  if (value instanceof Closure) return "[function]";
  return String(value);
}

/* ------------------------------ 对外接口 ------------------------------ */

const programCache = new Map<string, Node[]>();

function parseProgram(source: string): Node[] {
  const cached = programCache.get(source);
  if (cached) return cached;
  const program = new Parser(source).parseProgram();
  if (programCache.size >= 50) {
    const oldest = programCache.keys().next().value;
    if (oldest !== undefined) programCache.delete(oldest);
  }
  programCache.set(source, program);
  return program;
}

function declaresEntry(program: Node[], kind: UserScriptKind) {
  return program.some((statement) => {
    if (statement.type === "FunctionDeclaration" && statement.name === kind) return true;
    if (statement.type === "VariableDeclaration") {
      return statement.declarations.some(
        (declaration: { pattern: Node }) => declaration.pattern.type === "Identifier" && declaration.pattern.name === kind,
      );
    }
    return false;
  });
}

export function normalizeScriptKind(kind: unknown): UserScriptKind {
  return kind === "filter" ? "filter" : "operator";
}

/**
 * 校验用户脚本：语法可解析、且定义了与类型同名的入口函数。
 * 返回错误文案（英文，供接口直接回显），校验通过返回 undefined。
 */
export function validateUserScript(code: unknown, kind: unknown): string | undefined {
  const source = typeof code === "string" ? code : "";
  if (!source.trim()) return "Custom script is empty";
  if (source.length > MAX_CODE_LENGTH) return `Custom script is too long (max ${MAX_CODE_LENGTH} characters)`;
  const normalized = normalizeScriptKind(kind);
  try {
    const program = parseProgram(source);
    if (!declaresEntry(program, normalized)) return `Custom script must declare function ${normalized}(proxies)`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
}

/**
 * 在受限解释器中执行用户脚本，返回值会被清洗为纯 JSON 值。
 */
export function runUserScript(code: string, kind: unknown, proxies: unknown[], runtime: UserScriptRuntime): unknown {
  const normalized = normalizeScriptKind(kind);
  const program = parseProgram(code);
  const interpreter = new Interpreter(runtime);
  return toHostValue(interpreter.run(program, normalized, proxies));
}

function toHostValue(value: unknown, seen = new Set<unknown>()): unknown {
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === "string" || type === "boolean") return value;
  if (type === "number") return Number.isFinite(value) ? value : 0;
  if (type === "function" || type === "symbol" || type === "bigint") return undefined;
  if (value instanceof Closure) return undefined;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof RegExp) return String(value);
  if (Array.isArray(value)) return value.map((item) => toHostValue(item, seen));
  if (type === "object") {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const converted = toHostValue(item, seen);
      if (converted !== undefined) output[key] = converted;
    }
    seen.delete(value);
    return output;
  }
  return undefined;
}

function describeToken(token: Token): string {
  return token.type === "eof" ? "脚本结尾" : JSON.stringify(token.value);
}
