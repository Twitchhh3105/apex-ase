export { applyManagedBlock, removeManagedBlock, type BlockFormat } from './managed-blocks.js';
export { vetSkill, vetLogFile, sha256Hex, type VetFinding, type VetReport, type VetLogReport } from './vet.js';
export { runDoctor, type DoctorReport } from './doctor.js';
export {
  runCoverageVerification,
  loadCoverageReport,
  type CoverageReport,
  type CoverageStatus,
  type RuleCoverageVerification,
} from './coverage-probe.js';
export {
  detectWorkspace,
  installApex,
  updateApex,
  addTarget,
  removeTarget,
  uninstallApex,
  resolveKitRoot,
  type InstallOptions,
  type InstallPlanDiff,
  type InstallResult,
} from './installer.js';
export { testSkillsStandalone, type SkillContractCheck, type StandaloneTestSummary } from './skill-tester.js';
export {
  listModules,
  enableModule,
  disableModule,
  isModuleEnabled,
  type ModuleEntry,
  type ModulesStatus,
} from './workflows/modules.js';
export { routeRequest, type RouteDecision, type RouteSignals } from './workflows/router.js';
export {
  createSpec,
  lockCriteria,
  sliceSpec,
  runBuildStep,
  runAudit,
  runVerify,
  checkLaneEnforcement,
  runApexEntrypoint,
  type SpecOutput,
  type SliceOutput,
  type AuditOutput,
  type VerifyOutput,
  type EnforcementCheckResult,
  type ExecutionPlan,
} from './workflows/pipeline.js';
export { runClarify, type ClarifyOptions, type ClarifyOutput, type GlossaryTerm } from './workflows/clarify.js';
export { runSurvey, verifySurveyAnchors, type SurveyAnchor, type SurveyOutput, type VerifySurveyResult } from './workflows/survey.js';
export { runCheckpoint, type CheckpointOutput } from './workflows/checkpoint.js';
export {
  runSpecLint,
  runDriftCheck,
  runSpecCoverage,
  runDepsExistGate,
  runStackGates,
  type SpecLintResult,
  type DriftCheckResult,
  type SpecCoverageResult,
  type DepsExistGateResult,
  type StackGatesResult,
} from './workflows/ci-gates.js';
