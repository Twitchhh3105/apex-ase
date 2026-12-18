export { applyManagedBlock, removeManagedBlock, type BlockFormat } from './managed-blocks.js';
export { vetSkill, sha256Hex, type VetFinding, type VetReport } from './vet.js';
export { runDoctor, type DoctorReport } from './doctor.js';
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
  runApexEntrypoint,
  type SpecOutput,
  type SliceOutput,
  type AuditOutput,
  type VerifyOutput,
  type ExecutionPlan,
} from './workflows/pipeline.js';
