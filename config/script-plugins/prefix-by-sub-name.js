/**
 * 组合订阅脚本：把来源订阅的名称加到节点名上（默认作为前缀）。
 * 来源订阅名由后端在构建时写入 proxy._subName / proxy._subDisplayName。
 */
function operator(proxies) {
  const { separator = "-", suffix = false, dedupe = true } = $arguments;
  const sep = String(separator);
  const appendToName = suffix === true;

  return proxies.map((proxy) => {
    const subName = String(proxy._subDisplayName || proxy._subName || "").trim();
    if (!subName) return proxy;

    const node = { ...proxy };
    const name = String(node.name || "");
    const affix = appendToName ? `${sep}${subName}` : `${subName}${sep}`;

    // 防重复添加：已经带过这个订阅名就跳过
    if (dedupe === true && (appendToName ? name.endsWith(affix) : name.startsWith(affix))) {
      return node;
    }

    node.name = appendToName ? `${name}${affix}` : `${affix}${name}`;
    return node;
  });
}
