import type { InstallReport } from '../types';
import { currentDependencyInputs } from '../utils/dependency-inputs';
import type { PlannedAliasMapping } from './planning-types';
import {
  setDraftAnalysis,
  type AnalyzedProject,
  type ResolutionDraft,
} from './resolution-generation';

interface AliasPreparation {
  dependencies: readonly string[];
  markChanged: () => void;
  install: (mappings: PlannedAliasMapping[]) => Promise<InstallReport>;
  analyze: (success: boolean, prepared: readonly PlannedAliasMapping[]) => Promise<AnalyzedProject>;
}

/** Install and replan under the resolver's preparation lock. */
export async function prepareAliases(
  draft: ResolutionDraft,
  { dependencies, markChanged, install, analyze }: AliasPreparation,
): Promise<{ active: PlannedAliasMapping[]; blocked: ReadonlySet<string> }> {
  const report: InstallReport = {
    success: true,
    installed: [],
    reused: [],
    failed: [],
    errors: [],
  };
  draft.installation = report;
  draft.installDiagnostics = [];
  const blocked = new Set<string>();
  for (let corrective = false; ; corrective = true) {
    const planned = draft.analysis!.aliasMappings;
    if (planned.some(({ selection }) => selection.kind === 'install')) {
      currentDependencyInputs()?.invalidate();
      markChanged();
    }
    const result = await install(planned);
    report.success &&= result.success;
    for (const key of ['installed', 'reused', 'failed', 'errors'] as const) {
      report[key] = [...new Set([...report[key], ...result[key]])];
    }
    for (const aliasName of result.failed) {
      blocked.add(aliasName);
      draft.installDiagnostics.push({
        code: 'ALIAS_INSTALL_FAILED',
        severity: 'error',
        packageName:
          planned.find((mapping) => mapping.aliasName === aliasName)?.originalName ?? aliasName,
        aliases: [aliasName],
        message: 'Alias installation failed: ' + aliasName + '. ' + result.errors.join('; '),
      });
    }

    const verified = completedMappings(planned, result);
    const requiresReanalysis =
      result.installed.length > 0 ||
      result.failed.length > 0 ||
      verified.some(({ selection }) => selection.kind === 'install');
    if (!requiresReanalysis) return { active: verified, blocked };

    // Installation can reconcile the whole tree. Reusing a planned alias
    // also changes the verified providers for scopes and diagnostics.
    setDraftAnalysis(draft, await analyze(result.success, verified));
    const fresh = draft.analysis!.aliasMappings;
    const pending = fresh.filter(
      ({ selection, aliasName }) => selection.kind === 'install' && !blocked.has(aliasName),
    );
    if (result.success && pending.length > 0) {
      if (!corrective) continue;
      report.success = false;
      const message =
        'Dependency inputs changed during preparation; refusing to publish an unstable installation plan';
      report.errors.push(message);
      draft.installDiagnostics.push({
        code: 'PROJECT_STATE_CHANGED',
        severity: 'error',
        packageName: dependencies.join(', '),
        message,
      });
    }
    // Preserve failed candidates for doctor/prepare reports, while keeping
    // them out of runtime rules even if a failed install left files behind.
    for (const mapping of planned) {
      if (
        blocked.has(mapping.aliasName) &&
        !fresh.some((entry) => entry.aliasName === mapping.aliasName)
      )
        fresh.push(mapping);
    }
    const active = fresh.filter(
      ({ selection, aliasName }) => selection.kind === 'verified' && !blocked.has(aliasName),
    );
    if (report.success) {
      // The rebuilt graph can verify an existing alias absent from the plan.
      const reported = new Set([...report.installed, ...report.reused]);
      for (const { aliasName } of active) {
        if (!reported.has(aliasName)) report.reused.push(aliasName);
      }
    }
    return { active, blocked };
  }
}

export function completedMappings(
  aliasMappings: readonly PlannedAliasMapping[],
  { installed, reused, failed }: InstallReport,
): PlannedAliasMapping[] {
  const failedAliases = new Set(failed);
  const successfulAliases = new Set([...installed, ...reused]);
  return aliasMappings.filter(
    (mapping) => successfulAliases.has(mapping.aliasName) && !failedAliases.has(mapping.aliasName),
  );
}
