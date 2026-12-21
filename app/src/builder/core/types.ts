// The shapes the builder works with. Types only: nothing here runs.

// A graph is { nodes, edges }. An edge means "runs after". Small blocks are steps: a chain
// of them becomes one job. A chain splits into a new job where it branches or joins. Big
// blocks bring whole jobs from a guide file.
export interface GraphNode {
  id: string;
  // One of the block types, or an unknown name from a saved graph (it gets an error).
  type: string;
  x: number;
  y: number;
  // The saved settings. props() reads them into the shape each block uses.
  props?: unknown;
}
export interface Edge { from: string; to: string }
export interface Graph { nodes: GraphNode[]; edges: Edge[] }

export type BlockType =
  | 'start' | 'checkout' | 'setupNode' | 'setupPython' | 'setupJava' | 'setupGo'
  | 'npmCi' | 'runTests' | 'runCommand' | 'useAction' | PublishType | MoreType;
// The blocks of more-blocks.ts.
export type MoreType =
  | 'checkCode' | 'matrix' | 'services' | 'depReview' | 'codeScan' | 'saveFiles' | 'getFiles' | 'cache'
  | 'githubRelease' | 'releasePr' | 'attest' | 'buildImage' | 'scanImage' | 'signImage'
  | 'deployPages' | 'cloudLogin' | 'notify' | 'dependabot';
// The big blocks that publish to a registry, one for each entry of registries.ts.
export type PublishType = 'npmPublish' | 'pypiPublish' | 'mavenPublish' | 'cratesPublish' | 'goPublish';
// 'file': the block is a file of its own, in no job and joined to nothing.
export type BlockKind = 'start' | 'step' | 'jobs' | 'file';

// What blocks pass along.
export type TypeName = 'code' | 'node' | 'python' | 'java' | 'go' | 'deps' | 'tested' | 'published' | 'checked' | 'files' | 'image' | 'cloud';
// SetupLang: a language a setup block installs. Rust is already on GitHub's Ubuntu machines.
export type SetupLang = 'node' | 'python' | 'java' | 'go';
export type Lang = SetupLang | 'rust';
export interface IO { needs: TypeName[]; gives: TypeName[] }
export interface TypeInfo { label: string; long: string; from: string; gate?: boolean }

// ---------- settings of each block ----------
// jobName: the name of the job a block starts (any block may hold one).
// jobPermissions: what the token of that job may do besides contents: read. See PERMISSION_SCOPES.
// jobEnvironment, jobEnv, jobIf: environment:, env: and if: of that job. See job-extra.ts.
export interface BaseProps {
  jobName?: string; jobPermissions?: Record<string, 'read' | 'write'>;
  jobEnvironment?: string; jobEnv?: Record<string, string>; jobIf?: string;
}
export interface StartProps extends BaseProps {
  workflowName: string; fileName: string; onPush: boolean; branches: string; onTag: boolean;
  tags: string; paths: string; onPR: boolean; onManual: boolean;
  // The default branch of the user's repository, when it is known. It is not in the file.
  defaultBranch?: string;
  onSchedule: boolean; cron: string;
}
export interface VersionProps extends BaseProps { version: string }
export interface JavaProps extends BaseProps { distribution: string; version: string }
export interface TestProps extends BaseProps { language: Lang; command: string }
// isTest: the command runs tests. Not set: looksLikeTest(command) decides.
export interface CommandProps extends BaseProps { name: string; command: string; uses: string; isTest?: boolean }
// What an action's action.yml says, in the shape the builder keeps.
export interface ActionInput { description: string; required: boolean; default: string; deprecated: string }
export interface ActionMetaInfo {
  name: string; description: string; using: string;
  inputs: Record<string, ActionInput>;
  outputs: Record<string, { description: string }>;
}
// Use an action. action: 'owner/repo' or 'owner/repo/path'. ref: the version typed after @.
// sha: the commit that version was at when loaded ('' until then). meta: null until loaded.
// with: { input: value }. needs and gives: the types the user ticked.
export interface ActionProps extends BaseProps {
  action: string; ref: string; sha: string; meta: ActionMetaInfo | null;
  with: Record<string, string>; stepId: string; stepName: string;
  needs: TypeName[]; gives: TypeName[];
}
// The version of an action a block uses: the tag, and the commit it was at when it was looked up.
// gone: inputs the block sets that this version of the action does not have.
export interface Pin { ref: string; sha: string; gone?: string[] }
// The settings of the blocks in more-blocks.ts. pins: by 'owner/repo'.
export interface MoreProps extends BaseProps {
  pins?: Record<string, Pin>;
  check: string; waits: boolean;
  matrixLang: string; versions: string; onWindows: boolean; onMac: boolean; stopEarly: boolean;
  service: string; pgVersion: string; mysqlVersion: string; redisVersion: string; envName: string;
  cacheFor: string; cachePath: string; cacheKey: string;
  artifact: string; path: string; days: string;
  tagFrom: string; tag: string; attach: string; draft: boolean;
  releaseType: string; storedAs: string; sbom: boolean;
  registry: string; imageName: string; context: string; dockerfile: string; latest: boolean; cutoff: string;
  cloud: string; role: string; region: string; provider: string; account: string; clientId: string; tenantId: string; subscription: string;
  scanLang: string; severity: string; tell: string; interval: string; packages: boolean; grouped: boolean;
}
// Every setting any block has. props() gives the ones of the node's block.
export type AnyProps = Partial<StartProps & VersionProps & JavaProps & TestProps & CommandProps & ActionProps & MoreProps>;

// A field of the settings panel.
export interface Field {
  key: string;
  label: string;
  type: 'text' | 'check' | 'select' | 'area';
  def: string | boolean;
  help?: string;
  options?: string[];
  // Show the field only when this check is ticked (or when any of these is).
  when?: string;
  whenAny?: string[];
  // Show the field only when this select has one of these values.
  only?: { key: string; is: string[] };
}

// A block. kind: 'start' (one per graph), 'step' (small block) or 'jobs' (big block).
// fields: what the settings panel shows. step(props) returns the step's YAML.
// Methods (not arrow properties) so each block can take its own settings type.
export interface BlockDef {
  kind: BlockKind;
  title: string;
  icon: string;
  about: string;
  fields: Field[];
  // The page of the guide its jobs come from.
  guide?: string;
  // The block runs from your code (it does real work in its job).
  needsCode?: boolean;
  norm?(o: unknown): ActionProps;
  doesWork?(p: AnyProps): boolean;
  io(p: AnyProps): IO;
  summary(p: AnyProps): string;
  step?(p: AnyProps, x?: StepInfo): string;
  // solo: always a job of its own. opens: always starts a new job; the blocks after it can join it.
  solo?: boolean;
  opens?: boolean;
  // It changes something other people see, so it must wait for the tests.
  ships?: boolean;
  // The name of its job, when the user picks none.
  job?: string;
  // What its job needs: permissions, an if: line, a time limit in minutes, and lines at the top of the job.
  perms?(p: AnyProps): Record<string, 'read' | 'write'>;
  cond?(p: AnyProps): BlockCond;
  minutes?: number;
  outputs?: Readonly<Record<string, string>>;
}
// When a job of a block runs. main: only on the default branch. noPR: on anything but a pull
// request. tag: only for a tag. failure: only when a job above it failed.
export type BlockCond = 'main' | 'noPR' | 'tag' | 'failure';
// What a step must know about the rest of the graph. image: how to read the name with the digest,
// and the registry, of the image built above. many: the files it reads were saved by a matrix job.
// inMatrix: its own job is one.
export interface StepInfo { image?: { ref: string; registry: string }; many?: boolean; inMatrix?: boolean }

// ---------- compile() result ----------
export type Level = 'error' | 'warn' | 'info';
// What a problem is about, when a part of the page treats it in its own way. secret: a token or
// password is typed in. publish-order: the publish block does not wait for a test.
// no-publish-event: an event that starts the workflow, or every one, cannot publish.
// invalid-yaml-value: GitHub rejects the file because of this value.
export type ProblemCode = 'secret' | 'publish-order' | 'no-publish-event' | 'invalid-yaml-value';
export interface Problem { level: Level; text: string; node: string | null; code?: ProblemCode }
// into: not a file of its own. Its text goes inside this file of the user's repository, and path
// is only its name.
export interface OutFile { path: string; lang: string; text: string; main?: boolean; into?: string }
// The line ranges a block made: 0-based, `to` not included. step: where its step starts,
// on the first block of a job (whose range also holds the job's own lines).
export interface Span { file: string; from: number; to: number; step?: number }
// The type check of one block in its job.
export interface TypeCheck {
  needs: TypeName[]; gives: TypeName[];
  missing: TypeName[]; dup: TypeName[];
  fresh: boolean;
  // The job starts because it comes after a publish block: that block's title. Not set when it
  // starts because lines split or meet.
  after?: string;
  tool: SetupLang | '';
}
export interface JobLabel { label: string; n: number }
export interface CompileResult {
  problems: Problem[];
  files: OutFile[];
  jobOf: Record<string, JobLabel>;
  heads: Record<string, true>;
  types: Record<string, TypeCheck>;
  jobs: string[];
  spans: Record<string, Span[]>;
  // The permissions the blocks of a job add: first block -> what. Only when they add some.
  adds?: Record<string, Record<string, 'read' | 'write'>>;
  // The text a block shows on the canvas, when its settings alone would say something else.
  sums?: Record<string, string>;
}

// The code of one block, cut from the compile() output.
export interface BlockCode { file: string; path: string; code: string; lang: 'yaml'; note: string }

export interface ReasonParts { block: string; text: string; split: boolean }

export interface Template {
  title: string;
  desc: string;
  nodes: Array<[BlockType, Record<string, unknown>?]>;
  chain?: boolean;
  edges?: Array<[number, number]>;
}
// A part of the Templates menu. name: what the menu calls the template there. icon: only when the
// names of the group are short.
export interface TemplateGroup { title: string; items: Array<{ key: string; name: string; icon?: string }> }
