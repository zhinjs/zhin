import { resolveLocale } from 'zhin.js/i18n';
import type { SendContent } from '@zhin.js/core/runtime';
import { buildChoiceKeyboard } from '@zhin.js/plugin-game-hub/kit';
import type { AdvProfileRow, AdvSessionRow } from './models.js';
import { formatProgressCompact } from './profile-format.js';
import {
  ADV_PREFIX,
  getScene,
  sceneNarrative,
  stateFromSession,
  visibleChoices,
} from './story.js';

export function buildSceneInteractive(
  session: AdvSessionRow,
  extraNarrative = '',
  profile?: AdvProfileRow,
  channelType?: string,
): SendContent | null {
  const locale = resolveLocale(session.locale);
  const scene = getScene(session.scene_id, locale);
  if (!scene) return null;

  const state = stateFromSession(session);
  const choices = visibleChoices(scene, state);
  const terminal = scene.terminal || session.status !== 'active';

  let narrative = sceneNarrative(scene, state, locale);
  if (profile && !terminal) {
    narrative = `${formatProgressCompact(profile)}\n\n${narrative}`;
  }
  if (extraNarrative) {
    narrative += extraNarrative;
  }

  return buildChoiceKeyboard({
    gamePrefix: ADV_PREFIX,
    sessionId: session.id,
    narrative,
    choices: choices.map((c) => ({
      id: c.id,
      label: c.label,
      style: c.style,
    })),
    terminal,
    buttonsPerRow: 2,
    locale,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}
