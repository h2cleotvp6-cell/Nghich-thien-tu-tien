// ============================================================================
// THIÊN ĐẠO V1.1 – RUNTIME GOVERNANCE HOOK
// Thin, cycle-safe bridge connecting real gameplay commit paths to
// GovernanceService + evaluateAndCommitItem() before any state mutation.
// Default mode remains 'audit' so legacy save v5 & existing tests never break.
// Contract tests can inject a scoped strict GovernanceService via
// setRuntimeGovernanceService() / withRuntimeGovernanceService().
// ============================================================================

import type { ItemAcquisitionSource, ItemDef, PlayerState } from '../../types/game';
import { createDefaultRuleRegistry } from './registry/registerDefaultRules';
import { GovernanceService } from './core/GovernanceService';
import { attachV5ItemProvenance } from './provenance/ProvenancePersistence';
import {
  evaluateAndCommitItem,
  evaluateSupplyCandidate,
  type GovernedCommitOutcome,
  type GovernedFlowId,
} from './supply/generationPipeline';
import type { SupplyContext } from './supply/supplyContext';
import type { GovernanceMode } from './types';

let activeRuntimeService: GovernanceService | null = null;

export function getRuntimeGovernanceService(): GovernanceService {
  if (!activeRuntimeService) {
    activeRuntimeService = new GovernanceService({
      registry: createDefaultRuleRegistry(),
      mode: 'audit',
      enableCache: false,
      recordAudit: true,
    });
  }
  return activeRuntimeService;
}

export function setRuntimeGovernanceService(service: GovernanceService | null): void {
  activeRuntimeService = service;
}

export function withRuntimeGovernanceService<T>(
  service: GovernanceService,
  fn: () => T
): T {
  const prev = activeRuntimeService;
  activeRuntimeService = service;
  try {
    return fn();
  } finally {
    activeRuntimeService = prev;
  }
}

/**
 * Evaluates a candidate item against Governance BEFORE committing it into
 * PlayerState.inventory (and attaches schema-v5-compatible provenance).
 * On rejection (e.g. in strict mode or flow-scoped strict mode), returns the
 * original PlayerState reference UNTOUCHED with zero partial mutation.
 */
export function governPlayerItemCommit(
  player: PlayerState,
  item: ItemDef,
  qty: number,
  source: ItemAcquisitionSource | undefined,
  supplyContext: Partial<SupplyContext> | undefined,
  commitInventory: () => PlayerState,
  opts?: {
    flowId?: GovernedFlowId;
    forceMode?: GovernanceMode;
  }
): GovernedCommitOutcome<PlayerState> {
  const service = getRuntimeGovernanceService();
  const effectiveContext: Partial<SupplyContext> = {
    sourceType: supplyContext?.sourceType ?? source?.sourceType ?? 'inventory_grant',
    sourceId: supplyContext?.sourceId ?? source?.sourceLabel ?? item.id,
    locationId: supplyContext?.locationId,
    continentId: supplyContext?.continentId,
    regionId: supplyContext?.regionId,
    shopTier: supplyContext?.shopTier,
    factionId: supplyContext?.factionId,
    sectId: supplyContext?.sectId,
    sectTier: supplyContext?.sectTier,
    realmCeiling: supplyContext?.realmCeiling,
    playerId: supplyContext?.playerId ?? player.name,
    playerRealmIndex: supplyContext?.playerRealmIndex ?? player.realmIndex,
    worldDay: supplyContext?.worldDay ?? source?.day,
    generationReason: supplyContext?.generationReason,
    heritageVolume: supplyContext?.heritageVolume,
    isSecretStock: supplyContext?.isSecretStock,
    minOrgRank: supplyContext?.minOrgRank,
    isLegacyAsset: supplyContext?.isLegacyAsset,
    allowQuarantine: supplyContext?.allowQuarantine,
    domains: supplyContext?.domains ?? ['common', 'items', 'shops', 'rewards'],
    entityType: supplyContext?.entityType ?? 'item',
    entityId: supplyContext?.entityId ?? item.id,
    targetType: supplyContext?.targetType ?? 'candidate',
    metadata: supplyContext?.metadata,
  };

  return evaluateAndCommitItem(
    service,
    player,
    { item, qty, entityType: effectiveContext.entityType },
    effectiveContext,
    (_decision, provenance) => {
      const committed = commitInventory();
      if (source) {
        return attachV5ItemProvenance(committed, item.id, qty, provenance, source);
      }
      return committed;
    },
    opts
  );
}

/**
 * Evaluates a supply candidate (shop stock, merchant guild restock, auction lot,
 * NPC forSale entry) before admitting it into the runtime supply pool.
 */
export function governSupplyPoolCandidate(
  item: ItemDef,
  supplyContext: Partial<SupplyContext>,
  opts?: {
    flowId?: GovernedFlowId;
    forceMode?: GovernanceMode;
  }
): GovernedCommitOutcome<null> {
  return evaluateSupplyCandidate(getRuntimeGovernanceService(), item, supplyContext, opts);
}
