import type { DiceBiasMode, DiceOutcome, SseStage } from '@/types/api.types';

export interface NarrativeSegment {
  text: string;
  isAction: boolean;
}

const STAGE_LABELS: Record<SseStage, string> = {
  preparing_scene: 'Preparando escena...',
  building_context: 'Definiendo contexto y reglas...',
  compacting_memory: 'Compactando mensajes anteriores...',
  awaiting_model: 'Esperando respuesta del modelo...',
  updating_game_state: 'Actualizando estado de partida...',
};

const BIAS_LABELS: Record<DiceBiasMode, string> = {
  fair: 'Justo',
  favorable: 'Favorable',
  epic: 'Épico',
};

const BIAS_DESCRIPTIONS: Record<DiceBiasMode, string> = {
  fair: '1 tirada estándar sin ventaja ni alivio.',
  favorable: 'Ventaja: tira 2 dados y toma el mayor.',
  epic: 'Ventaja y alivio automático tras fallos seguidos.',
};

const OUTCOME_LABELS: Record<DiceOutcome, string> = {
  success: 'Éxito',
  partial_success: 'Éxito parcial',
  failure: 'Fallo',
};

export function getSseStageLabel(stage: SseStage): string {
  return STAGE_LABELS[stage] ?? 'Procesando turno...';
}

export function getDiceBiasLabel(mode: DiceBiasMode): string {
  return BIAS_LABELS[mode] ?? mode;
}

export function getDiceBiasDescription(mode: DiceBiasMode): string {
  return BIAS_DESCRIPTIONS[mode] ?? '';
}

export function getDiceOutcomeLabel(outcome: DiceOutcome): string {
  return OUTCOME_LABELS[outcome] ?? outcome;
}

export function formatCostUsd(rawCost: string | null | undefined): string {
  if (!rawCost) return '$0.0000';
  const parsed = Number(rawCost);
  if (!Number.isFinite(parsed) || parsed === 0) return '$0.0000';
  if (parsed < 0.0001) return `<$0.0001`;
  return `$${parsed.toFixed(parsed < 0.01 ? 5 : 4)}`;
}

export function formatTokenCount(count: number | null | undefined): string {
  if (count === null || count === undefined) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

export function formatRelativeDate(isoDate: string): string {
  const date = new Date(isoDate);
  const diffMs = Date.now() - date.getTime();
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 1) return 'Hace un momento';
  if (diffMinutes < 60) return `Hace ${diffMinutes} min`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `Hace ${diffDays} d`;
  return date.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
}

export function parseNarrativeSegments(content: string): NarrativeSegment[] {
  const segments: NarrativeSegment[] = [];
  const pattern = /\*([^*\n]+)\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(content);

  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: content.slice(lastIndex, match.index), isAction: false });
    }
    segments.push({ text: match[1] ?? '', isAction: true });
    lastIndex = match.index + match[0].length;
    match = pattern.exec(content);
  }

  if (lastIndex < content.length) {
    const tail = content.slice(lastIndex);
    const trailingOpenAction = tail.match(/^([\s\S]*?)\*([^*\n]+)$/);
    if (trailingOpenAction) {
      if (trailingOpenAction[1]) {
        segments.push({ text: trailingOpenAction[1], isAction: false });
      }
      segments.push({ text: trailingOpenAction[2] ?? '', isAction: true });
    } else {
      segments.push({ text: tail, isAction: false });
    }
  }

  return segments.length > 0 ? segments : [{ text: content, isAction: false }];
}
