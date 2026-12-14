import type { CommandExplanationItem } from './types.js';

export interface DiagnosticRule {
  id: string;
  title: string;
  patterns: readonly RegExp[];
  explanation: string;
  likelyCauses: readonly string[];
  nextSteps: readonly string[];
}

export const DIAGNOSTIC_RULES: Readonly<Record<string, readonly DiagnosticRule[]>> = {
  git: [
    {
      id: 'git.non-fast-forward',
      title: 'The remote rejected a non-fast-forward push',
      patterns: [/non-fast-forward/i, /fetch first/i, /!\s*\[rejected\]/i],
      explanation: 'The remote branch has commits that are not in the local branch, so Git refused to overwrite remote history.',
      likelyCauses: [
        'Another change was pushed to the remote branch before this push.',
        'The local branch was rebased or amended after its previous push.',
        'The local branch is based on an older remote commit.',
      ],
      nextSteps: [
        'Inspect the local and remote branch histories and their merge base.',
        'Review the remote changes, then choose an appropriate integration strategy for the branch policy.',
        'Do not force-push unless history rewriting is explicitly intended and permitted.',
      ],
    },
    {
      id: 'git.merge-conflict',
      title: 'Git found unresolved merge conflicts',
      patterns: [/merge conflict in/i, /automatic merge failed/i, /fix conflicts and then commit/i, /you have unmerged files/i],
      explanation: 'Git could not reconcile overlapping changes automatically, or the working tree still contains unresolved conflict entries.',
      likelyCauses: [
        'The same lines or adjacent content changed in both histories.',
        'One side changed a file that the other side moved or deleted.',
        'An earlier merge or rebase was left unresolved.',
      ],
      nextSteps: [
        'Inspect the working tree status and conflict markers without modifying files.',
        'Compare both versions and the base version to understand the intended change.',
        'After resolving deliberately, use the normal review and test process for the project.',
      ],
    },
    {
      id: 'git.authentication',
      title: 'Git could not authenticate or access the repository',
      patterns: [/authentication failed/i, /could not read (?:username|password)/i, /permission denied \(publickey\)/i, /invalid username or password/i, /repository not found/i],
      explanation: 'The remote did not accept the available credentials, or the repository is not visible to the current identity.',
      likelyCauses: [
        'Credentials are missing, expired, or no longer authorized.',
        'The SSH key or account does not have access to the repository.',
        'The remote URL or repository name is incorrect.',
      ],
      nextSteps: [
        'Inspect the remote URL and the selected credential or SSH identity.',
        'Verify repository access with the hosting provider.',
        'Check credential expiry and permissions without printing credential values.',
      ],
    },
  ],
  npm: [
    {
      id: 'npm.dependency-resolution',
      title: 'npm could not resolve the dependency tree',
      patterns: [/\bERESOLVE\b/i],
      explanation: 'The requested package versions or peer dependencies contain constraints that npm could not satisfy together.',
      likelyCauses: [
        'Two packages require incompatible peer dependency versions.',
        'A newly selected version conflicts with the existing lockfile.',
        'The dependency tree contains an invalid or unexpected override.',
      ],
      nextSteps: [
        'Read the full ERESOLVE dependency chain to identify the conflicting packages.',
        'Compare the requested versions with their declared peer dependency ranges.',
        'Review the manifest and lockfile changes before choosing compatible versions.',
      ],
    },
    {
      id: 'npm.not-found',
      title: 'npm could not find a requested package or version',
      patterns: [/\bE404\b/i, /npm ERR! 404/i, /404 Not Found/i],
      explanation: 'The configured registry returned not found for a package, version, or request path.',
      likelyCauses: [
        'The package name or requested version is misspelled or unpublished.',
        'The package is private or unavailable to the current registry identity.',
        'The configured registry or scope mapping is incorrect.',
      ],
      nextSteps: [
        'Check the exact package name, version, scope, and configured registry.',
        'Verify that the package version exists and is visible to the current identity.',
        'Review registry and scope configuration without exposing credentials.',
      ],
    },
    {
      id: 'npm.authentication',
      title: 'npm registry authentication failed',
      patterns: [/\bE40[13]\b/i, /need auth/i, /requires authentication/i, /authentication required/i, /unable to authenticate/i],
      explanation: 'The registry rejected or did not receive credentials required for the operation.',
      likelyCauses: [
        'The registry token is missing, expired, or invalid.',
        'The credentials belong to a different registry or scope.',
        'The account lacks permission for the requested package operation.',
      ],
      nextSteps: [
        'Inspect registry and scope configuration while keeping tokens redacted.',
        'Verify the account and token permissions with the registry provider.',
        'Check whether authentication is required for this package and operation.',
      ],
    },
  ],
  pnpm: [
    {
      id: 'pnpm.lockfile',
      title: 'The pnpm lockfile is missing, incompatible, or out of date',
      patterns: [/ERR_PNPM_OUTDATED_LOCKFILE/i, /ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY/i, /broken lockfile/i, /lockfile is not up to date/i, /lockfile.*(?:outdated|incompatible)/i],
      explanation: 'pnpm found a mismatch between package manifests and the lockfile, or could not use the available lockfile data.',
      likelyCauses: [
        'A dependency manifest changed without a corresponding lockfile update.',
        'The lockfile was generated by an incompatible pnpm version or settings.',
        'Lockfile metadata or resolved dependency entries are missing.',
      ],
      nextSteps: [
        'Compare dependency manifests with the current lockfile.',
        'Check the project pnpm version, lockfile version, and installation settings.',
        'Review the intended manifest and lockfile changes together.',
      ],
    },
    {
      id: 'pnpm.workspace',
      title: 'pnpm could not resolve a workspace package or project',
      patterns: [/ERR_PNPM_WORKSPACE_PKG_NOT_FOUND/i, /no projects found/i, /outside of the workspace/i, /not found in the workspace/i, /workspace (?:package|project).*(?:not found|missing)/i, /workspace protocol/i],
      explanation: 'The workspace selection or a workspace dependency does not match the projects known to pnpm.',
      likelyCauses: [
        'The workspace configuration does not include the requested package directory.',
        'A package name, filter, or workspace dependency reference is incorrect.',
        'The command ran from a directory with a different workspace root.',
      ],
      nextSteps: [
        'Inspect the workspace manifest and the package name in the target package manifest.',
        'Check the selected working directory, workspace root, and package filters.',
        'Verify that the referenced package is included by the workspace patterns.',
      ],
    },
  ],
  node: [
    {
      id: 'node.module-not-found',
      title: 'Node.js could not resolve a module',
      patterns: [/cannot find (?:module|package)/i, /ERR_MODULE_NOT_FOUND/i],
      explanation: 'The module resolver could not find the requested dependency or file from the importing module.',
      likelyCauses: [
        'The dependency is not installed or is not declared for this package.',
        'The import path, package export, or file extension is incorrect.',
        'The module is being resolved from an unexpected working directory or module format.',
      ],
      nextSteps: [
        'Inspect the import specifier and the importing file shown in the stack trace.',
        'Check the dependency declaration, installation state, and package exports.',
        'Verify relative paths, extensions, and the intended CommonJS or ESM module format.',
      ],
    },
    {
      id: 'node.assertion',
      title: 'A Node.js assertion failed',
      patterns: [/\bAssertionError\b/i, /ERR_ASSERTION/i, /assert(?:ion)? failed/i],
      explanation: 'An assertion observed a value or condition different from what the code expected.',
      likelyCauses: [
        'The code behavior changed or produced an unexpected value.',
        'The assertion expectation or test fixture is outdated or incorrect.',
        'Input, environment, or timing differs from the expected conditions.',
      ],
      nextSteps: [
        'Compare the actual and expected values in the assertion output.',
        'Inspect the stack frame that initiated the assertion.',
        'Review recent behavior and fixture changes before changing an expectation.',
      ],
    },
  ],
  python: [
    {
      id: 'python.module-not-found',
      title: 'Python could not import a module',
      patterns: [/ModuleNotFoundError/i, /No module named/i],
      explanation: 'The active Python interpreter could not find the named module on its import path.',
      likelyCauses: [
        'The dependency is absent from the active environment.',
        'A different interpreter or virtual environment is being used.',
        'The module name, local file layout, or import path is incorrect.',
      ],
      nextSteps: [
        'Identify the active interpreter and virtual environment without changing them.',
        'Compare the import name with the project dependency declarations.',
        'Inspect the module search path and local files for naming conflicts.',
      ],
    },
    {
      id: 'python.type-error',
      title: 'Python raised a TypeError',
      patterns: [/\bTypeError:/i],
      explanation: 'An operation or call received an object of an unsupported type or an incompatible set of arguments.',
      likelyCauses: [
        'A function received the wrong number or kind of arguments.',
        'A value is None or another type where a different interface was expected.',
        'The code and the called API expect different signatures.',
      ],
      nextSteps: [
        'Read the TypeError message and the innermost application stack frame.',
        'Inspect the runtime argument types and the called function signature.',
        'Check recent API and data-flow changes around that call.',
      ],
    },
  ],
  docker: [
    {
      id: 'docker.manifest',
      title: 'Docker could not find a matching image manifest',
      patterns: [/manifest unknown/i, /manifest for .* not found/i, /no matching manifest/i],
      explanation: 'The registry has no manifest for the requested image reference or no image matching the requested platform.',
      likelyCauses: [
        'The image name or tag does not exist or is not visible to this identity.',
        'The image does not publish the requested operating system or architecture.',
        'The registry or platform selection is incorrect.',
      ],
      nextSteps: [
        'Check the image repository, tag, registry, and access permissions.',
        'Inspect the image available platforms and compare them with the requested platform.',
        'Review whether the image reference should use a specific published tag or digest.',
      ],
    },
    {
      id: 'docker.connection',
      title: 'The Docker client could not connect to the daemon',
      patterns: [/cannot connect to the docker daemon/i, /docker daemon.*not running/i, /error during connect/i, /is the docker daemon running/i],
      explanation: 'The client sent the request to a daemon endpoint that was unavailable or refused the connection.',
      likelyCauses: [
        'The Docker daemon or desktop application is not running.',
        'The selected Docker context or socket is incorrect.',
        'The current user cannot access the daemon socket.',
      ],
      nextSteps: [
        'Inspect the selected Docker context and daemon endpoint.',
        'Check daemon or desktop application status and its connection logs.',
        'Verify socket permissions without printing credentials or changing access.',
      ],
    },
  ],
  tsc: [
    {
      id: 'tsc.type-error',
      title: 'TypeScript reported a compile-time error',
      patterns: [/error TS\d{1,5}:[^\r\n]*/i],
      explanation: 'The TypeScript checker rejected source code or configuration that did not satisfy its type rules.',
      likelyCauses: [
        'A value or expression has a type incompatible with its declared use.',
        'Project configuration includes unexpected files or compiler settings.',
        'Source and dependency type declarations are inconsistent.',
      ],
      nextSteps: [
        'Read the first TypeScript error and inspect its reported source location.',
        'Check the inferred types, declarations, and relevant compiler options.',
        'Address root-cause errors before following secondary errors in the same dependency chain.',
      ],
    },
  ],
  tests: [
    {
      id: 'tests.assertion',
      title: 'A test assertion failed',
      patterns: [/\bAssertionError\b/i, /ERR_ASSERTION/i, /expect\(received\)/i, /Expected:[^\r\n]*/i, /Received:[^\r\n]*/i],
      explanation: 'The test observed an actual result that did not satisfy its expected condition.',
      likelyCauses: [
        'The behavior under test changed.',
        'The expected value or test fixture no longer matches the intended behavior.',
        'The test depends on environment, ordering, or asynchronous timing.',
      ],
      nextSteps: [
        'Compare the expected and received values and inspect the failing test location.',
        'Review recent changes to the behavior and its fixtures.',
        'Check test isolation and asynchronous completion before changing expectations.',
      ],
    },
    {
      id: 'tests.snapshot',
      title: 'One or more snapshot comparisons failed',
      patterns: [/snapshot[^\r\n]*(?:failed|mismatch|obsolete|does not match)/i, /(?:failed|mismatch)[^\r\n]*snapshot/i, /Snapshot Summary/i, /toMatchSnapshot/i],
      explanation: 'The serialized value produced by the test differs from its stored snapshot, or snapshot state is inconsistent.',
      likelyCauses: [
        'Rendered or serialized output changed.',
        'The stored snapshot is stale or was generated in a different environment.',
        'Unstable ordering, timestamps, or generated identifiers affect serialization.',
      ],
      nextSteps: [
        'Inspect the snapshot diff and confirm which output change is intended.',
        'Review serializers and sources of nondeterministic output.',
        'Treat any snapshot update as a reviewed behavior change, not an automatic repair.',
      ],
    },
  ],
};

export function genericExplanation(tool: string): CommandExplanationItem {
  return {
    id: 'command.unrecognized',
    title: tool === 'unknown' ? 'No diagnostic rule matches this command' : `No diagnostic rule matches this ${tool} failure`,
    explanation: 'The supplied output does not contain a known signature. This is an explicit fallback, not a diagnosis.',
    likelyCauses: [
      'The failure is application-specific or is not represented in the diagnostic rules.',
      'Relevant output was omitted or truncated before it was supplied.',
    ],
    nextSteps: [
      'Review the complete sanitized stdout and stderr and the reported exit code.',
      'Consult the documentation for the command and inspect the environment in which it ran.',
    ],
    evidence: [],
  };
}
