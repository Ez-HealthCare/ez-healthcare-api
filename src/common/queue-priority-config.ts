import { QUEUE_PRIORITY_DEFAULTS } from './constants/clinical.constants';

export interface QueuePrioritySettings {
  alphaWaitWeight: number;
  betaDistanceWeight: number;
  autoPriorityRecall: boolean;
}

export function parseQueuePriorityConfig(value: string): QueuePrioritySettings {
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Cấu hình phải là đối tượng JSON.');
  for (const field of ['alphaWaitWeight', 'betaDistanceWeight']) {
    const number = parsed[field];
    if (
      number !== undefined &&
      (typeof number !== 'number' || !Number.isFinite(number) || number < 0)
    )
      throw new Error('Trọng số cấu hình phải là số hữu hạn không âm.');
  }
  if (parsed.autoPriorityRecall !== undefined && typeof parsed.autoPriorityRecall !== 'boolean')
    throw new Error('autoPriorityRecall phải là boolean.');
  return {
    alphaWaitWeight: parsed.alphaWaitWeight ?? QUEUE_PRIORITY_DEFAULTS.alphaWaitWeight,
    betaDistanceWeight: parsed.betaDistanceWeight ?? QUEUE_PRIORITY_DEFAULTS.betaDistanceWeight,
    autoPriorityRecall: parsed.autoPriorityRecall ?? QUEUE_PRIORITY_DEFAULTS.autoPriorityRecall,
  };
}

export function resolveQueuePriorityConfig(value?: string | null): QueuePrioritySettings {
  if (value == null) return { ...QUEUE_PRIORITY_DEFAULTS };
  try {
    return parseQueuePriorityConfig(value);
  } catch {
    return { ...QUEUE_PRIORITY_DEFAULTS };
  }
}

export function routeHeuristicCost(
  waitMinutes: number,
  floorDifference: number,
  config: QueuePrioritySettings,
): number {
  const value = config.alphaWaitWeight * waitMinutes + config.betaDistanceWeight * floorDifference;
  const finite = Number.isFinite(value)
    ? value
    : QUEUE_PRIORITY_DEFAULTS.alphaWaitWeight * waitMinutes +
      QUEUE_PRIORITY_DEFAULTS.betaDistanceWeight * floorDifference;
  return Number(finite.toFixed(2));
}
