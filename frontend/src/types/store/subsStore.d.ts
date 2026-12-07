interface SubsStoreState {
  subs: Sub[];
  collections: Collection[];
  files: SubStoreFile[];
  artifacts: SubStoreArtifact[];
  platforms: SubStorePlatform[];
  flows: FlowsDict;
}

interface SubStorePlatform {
  id: string;
  name?: string;
  type: 'gist' | 's3';
  gistToken?: string;
  githubApiUrl?: string;
  s3Endpoint?: string;
  s3Region?: string;
  s3Bucket?: string;
  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  createdAt?: number;
  updatedAt?: number;
}

interface SubStoreFile {
  id: string;
  name: string;
  type: 'text' | 'mihomoConfig';
  source?: string;
  url?: string;
  ua?: string;
  mergeSources?: string;
  ignoreFailedRemote?: boolean;
  sourceType?: string;
  sourceName?: string;
  mode?: string;
  subInfoUrl?: string;
  subInfoUa?: string;
  remark?: string;
  tag?: string[];
  icon?: string;
  isIconColor?: boolean;
  displayName?: string;
  download?: boolean;
  process?: Record<string, unknown>[];
}

interface SubStoreArtifact {
  id: string;
  name: string;
  sourceType: 'source' | 'collection' | 'file';
  source: string;
  target: string;
  displayName?: string;
  upload?: boolean;
  channel?: 'gist' | 's3';
  platformId?: string;
  url?: string;
  syncedAt?: number;
  lastSyncError?: string;
  createdAt?: number;
  updatedAt?: number;
}

interface FlowsDict {
  [key: string]: Flow | ErrorResponse;
}

// 结构有点乱 太难定义
// type Process1 = {
//   key: string;
//   value: boolean;
// };
//
// type Process2 = {
//   [key: string]: string;
// };

type ProcessArg = any;

interface Process {
  type: string;
  id?: string;
  customName?: string;
  args?: ProcessArg;
  disabled?: boolean;
}

interface Sub {
  name: string;
  content?: string;
  displayName?: string;
  remark?: string;
  url?: string;
  source: 'remote' | 'local';
  icon?: string;
  isIconColor?: boolean;
  ua?: string;
  subUserinfo?: string;
  tag?: string[];
  process: Process[];
}

interface Collection {
  name: string;
  displayName?: string;
  remark?: string;
  process: Process[];
  subscriptions: string[];
  subUserinfo?: string;
  icon?: string;
  isIconColor?: boolean;
  tag?: string[];
}

interface Flow {
  status: 'success' | 'noFlow';
  showRemaining?: boolean;
  hideExpire?: boolean;
  data: {
    planName?: string;
    appUrl?: string;
    remainingDays?: number;
    expires?: number;
    total: number;
    usage: {
      upload: number;
      download: number;
    };
  };
}

type GetOne<T extends Sub | Collection> = (name: string) => T;
