export * from './contracts.js';
export { parseShellCommand, type ParsedShell, type PipelineSegment, type SimpleCommand } from './shell-parser.js';
export { evaluateGuardEvent, evaluateGuardEventAsync, validateGuardEvent, type EvaluateOptions } from './engine.js';
export { discoverAdapterById, discoverPlugins } from './plugin-loader.js';
export { runGuardCli } from './cli.js';
export { checkBlockDestructive } from './rules/block-destructive.js';
export { checkProtectConfig, extractTargetPaths, isProtectedPath } from './rules/protect-config.js';
export { checkProtectSecrets } from './rules/protect-secrets.js';
export { checkTestIntegrity } from './rules/test-integrity.js';
export { checkFinishGate } from './rules/finish-gate.js';
export { checkBudgetBreaker } from './rules/budget-breaker.js';
export {
  checkRealDependenciesAsync,
  checkRealDependenciesSync,
  detectTyposquat,
  levenshteinDistance,
  type DepCandidate,
} from './rules/real-dependencies.js';
export { checkLaneEscalation } from './rules/lane-escalation.js';
export { checkPhaseGate } from './rules/phase-gate.js';
export {
  isNonProdFilePath,
  isTestFilePath,
  runTestsInTempWorktree,
  verifyPipelineDisciplineOnGitOrCi,
  type TempTestRunResult,
} from './trust-verify.js';
export { resolveAdapterPipelineContext, type AdapterPipelineContext } from './mode-resolver.js';
export {
  detectPromptInjection,
  sanitizeUntrustedLog,
  type InjectionDetection,
} from './injection.js';
export { SqliteWalLedger, defaultLedgerPath, openLedger } from './ledger.js';
export {
  parseApprovers,
  loadApproversAtRef,
  canPreCommitApproveConfig,
  verifyCommitSignature,
  verifyRangeProtectedSignatures,
  signPayloadWithSshKey,
  verifyDetachedPayloadSignature,
  buildCriteriaLockPayload,
  verifyCriteriaLockApprovals,
  type ParsedApprovers,
  type ApprovalCheckResult,
  type CriteriaLockApproval,
} from './approvers.js';
