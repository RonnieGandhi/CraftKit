export { analyzeSecrets, analyzeSecretText } from './repository.js';
export { scanText, scanTextWithLineNumbers, scanSecrets, shannonEntropy, globMatch } from './engine.js';
export { registerSecrets, SECRET_SCAN_EXIT_CODES } from './cli.js';
export type { AnalyzeSecretsOptions, SecretScanTextInput } from './repository.js';
export type { RegisterSecretsOptions } from './cli.js';
export type { SecretAnalysis, SecretFinding, SecretScanOptions, SecretScanSource, SecretSuppression, TextScanOptions } from './engine.js';
