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
