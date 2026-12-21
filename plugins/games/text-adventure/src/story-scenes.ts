import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { GameState, Scene } from './story-types.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const T = (lines: string[]) => lines.join('\n');

/** 非终局场景 28 个 + 终局 12 个 */
function createScenes(locale: Locale): Record<string, Scene> {
  return {
  start: {
    id: 'start',
    text: (s) => {
      const lines = [
        text(locale)('story1'),
        '',
        text(locale)('story2'),
      ];
      if (s.inventory.includes('torch')) lines.push('', text(locale)('story3'));
      if (s.flags.spirit_met) lines.push('', text(locale)('story4'));
      if (s.flags.saw_map) lines.push('', text(locale)('story5'));
      return lines.join('\n');
    },
    choices: [
      { id: 'push_door', label: text(locale)('story6'), style: 'primary' },
      { id: 'search_rubble', label: text(locale)('story7') },
      { id: 'climb_tower', label: text(locale)('story8') },
      { id: 'vine_path', label: text(locale)('story9'), requires: (s) => s.flags.spirit_met },
      { id: 'leave', label: text(locale)('story10'), style: 'danger' },
    ],
  },

  rubble: {
    id: 'rubble',
    text: T([
      text(locale)('story11'),
      text(locale)('story12'),
    ]),
    choices: [
      { id: 'take_torch', label: text(locale)('story13'), requires: (s) => !s.inventory.includes('torch') },
      { id: 'take_blade', label: text(locale)('story14'), requires: (s) => !s.inventory.includes('rusted_blade') },
      { id: 'back_entrance', label: text(locale)('story15') },
    ],
  },

  watchtower: {
    id: 'watchtower',
    text: (s) => T([
      text(locale)('story16'),
      '',
      s.flags.saw_map
        ? text(locale)('story17')
        : text(locale)('story18'),
      text(locale)('story19'),
    ]),
    choices: [
      { id: 'survey_map', label: text(locale)('story20'), requires: (s) => !s.flags.saw_map },
      { id: 'take_chart_fragment', label: text(locale)('story21'), requires: (s) => !s.inventory.includes('star_chart') },
      { id: 'enter_observatory', label: text(locale)('story22'), requires: (s) => s.flags.saw_map },
      { id: 'descend_tower', label: text(locale)('story23') },
    ],
  },

  vine_path: {
    id: 'vine_path',
    text: T([text(locale)('story24'), '', text(locale)('story25')]),
    choices: [
      { id: 'enter_garden', label: text(locale)('story26') },
      { id: 'back_entrance', label: text(locale)('story15') },
    ],
  },

  corridor: {
    id: 'corridor',
    text: (s) => {
      const lit = s.inventory.includes('torch');
      const lines = [
        lit ? text(locale)('story27') : text(locale)('story28'),
        text(locale)('story29'),
      ];
      if (s.flags.knows_sequence) lines.push('', text(locale)('story30'));
      return lines.join('\n');
    },
    choices: [
      { id: 'go_blue', label: text(locale)('story31') },
      { id: 'go_stairs', label: text(locale)('story32') },
      { id: 'go_flooded', label: text(locale)('story33') },
      { id: 'study_mural', label: text(locale)('story34'), requires: (s) => s.inventory.includes('torch') },
      { id: 'enter_bell_tower', label: text(locale)('story35'), requires: (s) => s.flags.spirit_met },
      { id: 'go_back', label: text(locale)('story36') },
    ],
  },

  mural_room: {
    id: 'mural_room',
    text: T([
      text(locale)('story37'),
      '',
      text(locale)('story38'),
      text(locale)('story39'),
    ]),
    choices: [
      { id: 'memorize', label: text(locale)('story40') },
      { id: 'enter_whisper', label: text(locale)('story41'), requires: (s) => s.flags.knows_sequence },
      { id: 'back_corridor', label: text(locale)('story42') },
    ],
  },

  whisper_gallery: {
    id: 'whisper_gallery',
    text: T([
      text(locale)('story43'),
      '',
      text(locale)('story44'),
      text(locale)('story45'),
    ]),
    choices: [
      { id: 'listen_deep', label: text(locale)('story46'), requires: (s) => !s.flags.whisper_lore },
      { id: 'back_mural', label: text(locale)('story47') },
    ],
  },

  spring: {
    id: 'spring',
    text: (s) => T([
      text(locale)('story48'),
      '',
      s.flags.spirit_met ? text(locale)('story49') : text(locale)('story50'),
      !s.flags.healed ? text(locale)('story51') : text(locale)('story52'),
    ]),
    choices: [
      { id: 'drink', label: text(locale)('story53'), requires: (s) => !s.flags.healed },
      { id: 'take_gem', label: text(locale)('story54'), requires: (s) => !s.inventory.includes('gem') },
      { id: 'talk_spirit', label: text(locale)('story55'), requires: (s) => !s.flags.spirit_met },
      { id: 'offer_gem', label: text(locale)('story56'), requires: (s) => s.inventory.includes('gem') && !s.inventory.includes('amulet') },
      { id: 'leave_spring', label: text(locale)('story57') },
    ],
  },

  flooded_hall: {
    id: 'flooded_hall',
    text: (s) => T([
      text(locale)('story58'),
      '',
      text(locale)('story59'),
      s.inventory.includes('elf_feather') ? text(locale)('story60') : text(locale)('story61'),
    ]),
    choices: [
      { id: 'wade_market', label: text(locale)('story62') },
      { id: 'use_feather_wade', label: text(locale)('story63'), requires: (s) => s.inventory.includes('elf_feather') },
      { id: 'drink_elixir_warm', label: text(locale)('story64'), requires: (s) => s.inventory.includes('elixir') },
      { id: 'back_corridor', label: text(locale)('story42') },
    ],
  },

  market_ruins: {
    id: 'market_ruins',
    text: T([
      text(locale)('story65'),
      '',
      text(locale)('story66'),
    ]),
    choices: [
      { id: 'buy_mask_coin', label: text(locale)('story67'), requires: (s) => s.inventory.includes('silver_coin') && !s.inventory.includes('masquerade_mask') },
      { id: 'trade_gem_coin', label: text(locale)('story68'), requires: (s) => s.inventory.includes('gem') },
      { id: 'go_bridge', label: text(locale)('story69') },
      { id: 'leave_market', label: text(locale)('story70') },
    ],
  },

  garden: {
    id: 'garden',
    text: (s) => T([
      text(locale)('story71'),
      '',
      text(locale)('story72'),
      s.inventory.includes('herb') ? text(locale)('story73') : text(locale)('story74'),
    ]),
    choices: [
      { id: 'pick_herb', label: text(locale)('story75'), requires: (s) => !s.inventory.includes('herb') },
      { id: 'rest_tree', label: text(locale)('story76'), requires: (s) => !s.flags.rested },
      { id: 'enter_greenhouse', label: text(locale)('story77') },
      { id: 'open_iron_door', label: text(locale)('story78'), requires: (s) => s.inventory.includes('key') },
      { id: 'stay_forever', label: text(locale)('story79'), requires: (s) => s.flags.rested && s.flags.spirit_met },
      { id: 'back_corridor', label: text(locale)('story42') },
    ],
  },

  greenhouse: {
    id: 'greenhouse',
    text: T([
      text(locale)('story80'),
      '',
      text(locale)('story81'),
    ]),
    choices: [
      { id: 'brew_elixir', label: text(locale)('story82'), requires: (s) => s.inventory.includes('herb') && !s.inventory.includes('elixir') },
      { id: 'back_garden', label: text(locale)('story83') },
    ],
  },

  library: {
    id: 'library',
    text: (s) => T([
      text(locale)('story84'),
      '',
      text(locale)('story85'),
      s.flags.read_archive ? text(locale)('story86') : text(locale)('story87'),
    ]),
    choices: [
      { id: 'take_scroll', label: text(locale)('story88'), requires: (s) => !s.inventory.includes('scroll') },
      { id: 'take_key', label: text(locale)('story89'), requires: (s) => !s.inventory.includes('key') },
      { id: 'read_archive', label: text(locale)('story90'), requires: (s) => !s.flags.read_archive },
      { id: 'enter_forge', label: text(locale)('story91'), requires: (s) => s.inventory.includes('scroll') },
      { id: 'back_garden', label: text(locale)('story83') },
    ],
  },

  ember_forge: {
    id: 'ember_forge',
    text: (s) => T([
      text(locale)('story92'),
      '',
      text(locale)('story93'),
      s.flags.forged_blade ? text(locale)('story94') : text(locale)('story95'),
    ]),
    choices: [
      { id: 'forge_blade', label: text(locale)('story96'), requires: (s) => s.inventory.includes('rusted_blade') && !s.flags.forged_blade },
      { id: 'upgrade_amulet', label: text(locale)('story97'), requires: (s) => s.inventory.includes('amulet') && s.inventory.includes('moon_shard') && !s.flags.amulet_upgraded },
      { id: 'back_library', label: text(locale)('story98') },
    ],
  },

  bell_tower: {
    id: 'bell_tower',
    text: T([
      text(locale)('story99'),
      '',
      text(locale)('story100'),
    ]),
    choices: [
      { id: 'ring_bell', label: text(locale)('story101'), requires: (s) => !s.inventory.includes('spirit_bell') },
      { id: 'back_corridor', label: text(locale)('story42') },
    ],
  },

  depths: {
    id: 'depths',
    text: T([
      text(locale)('story102'),
      '',
      text(locale)('story103'),
    ]),
    choices: [
      { id: 'fight', label: text(locale)('story104'), style: 'danger' },
      { id: 'fight_blade', label: text(locale)('story105'), requires: (s) => s.flags.forged_blade },
      { id: 'use_torch', label: text(locale)('story106'), requires: (s) => s.inventory.includes('torch') },
      { id: 'use_herb', label: text(locale)('story107'), requires: (s) => s.inventory.includes('herb') },
      { id: 'flee', label: text(locale)('story108') },
    ],
  },

  crypt_entry: {
    id: 'crypt_entry',
    text: T([
      text(locale)('story109'),
      '',
      text(locale)('story110'),
    ]),
    choices: [
      { id: 'go_vault', label: text(locale)('story111') },
      { id: 'go_catacombs', label: text(locale)('story112') },
      { id: 'go_spider', label: text(locale)('story113') },
      { id: 'go_sealed', label: text(locale)('story114'), requires: (s) => s.inventory.includes('spirit_bell') && s.inventory.includes('compass') },
      { id: 'back_corridor', label: text(locale)('story42') },
    ],
  },

  spider_nest: {
    id: 'spider_nest',
    text: T([
      text(locale)('story115'),
      '',
      text(locale)('story116'),
    ]),
    choices: [
      { id: 'cut_web_blade', label: text(locale)('story117'), requires: (s) => s.flags.forged_blade },
      { id: 'burn_web', label: text(locale)('story118'), requires: (s) => s.inventory.includes('torch') },
      { id: 'flee_spider', label: text(locale)('story119'), style: 'danger' },
    ],
  },

  shadow_maze: {
    id: 'shadow_maze',
    text: T([
      text(locale)('story120'),
      '',
      text(locale)('story121'),
    ]),
    choices: [
      { id: 'navigate_compass', label: text(locale)('story122'), requires: (s) => s.inventory.includes('compass') },
      { id: 'wander_maze', label: text(locale)('story123'), style: 'danger' },
      { id: 'back_spider', label: text(locale)('story124') },
    ],
  },

  catacombs: {
    id: 'catacombs',
    text: T([
      text(locale)('story125'),
      '',
      text(locale)('story126'),
      text(locale)('story127'),
    ]),
    choices: [
      { id: 'read_scroll', label: text(locale)('story128'), requires: (s) => s.inventory.includes('scroll') },
      { id: 'dash_trap', label: text(locale)('story129'), style: 'danger' },
      { id: 'enter_prison', label: text(locale)('story130') },
      { id: 'take_key_skeleton', label: text(locale)('story131'), requires: (s) => !s.inventory.includes('key') },
      { id: 'back_crypt', label: text(locale)('story132') },
    ],
  },

  prison_cell: {
    id: 'prison_cell',
    text: T([
      text(locale)('story133'),
      '',
      text(locale)('story134'),
      text(locale)('story135'),
    ]),
    choices: [
      { id: 'take_coin', label: text(locale)('story136'), requires: (s) => !s.inventory.includes('silver_coin') },
      { id: 'free_ghost', label: text(locale)('story137'), requires: (s) => s.inventory.includes('elf_feather') },
      { id: 'back_catacombs', label: text(locale)('story138') },
    ],
  },

  ossuary: {
    id: 'ossuary',
    text: T([
      text(locale)('story139'),
      '',
      text(locale)('story140'),
    ]),
    choices: [
      { id: 'answer_greed', label: text(locale)('story141') },
      { id: 'answer_flood', label: text(locale)('story142') },
      { id: 'answer_star', label: text(locale)('story143'), style: 'primary' },
      { id: 'back_catacombs', label: text(locale)('story138') },
    ],
  },

  ghost_bridge: {
    id: 'ghost_bridge',
    text: T([
      text(locale)('story144'),
      '',
      text(locale)('story145'),
    ]),
    choices: [
      { id: 'pay_coin', label: text(locale)('story146'), requires: (s) => s.inventory.includes('silver_coin') },
      { id: 'cross_feather', label: text(locale)('story147'), requires: (s) => s.inventory.includes('elf_feather') },
      { id: 'back_market', label: text(locale)('story148') },
    ],
  },

  crystal_cave: {
    id: 'crystal_cave',
    text: T([
      text(locale)('story149'),
      '',
      text(locale)('story150'),
    ]),
    choices: [
      { id: 'take_moon_shard', label: text(locale)('story151'), requires: (s) => !s.inventory.includes('moon_shard') },
      { id: 'take_feather', label: text(locale)('story152'), requires: (s) => !s.inventory.includes('elf_feather') },
      { id: 'enter_moon_pool', label: text(locale)('story153') },
      { id: 'back_bridge', label: text(locale)('story154') },
    ],
  },

  moon_pool: {
    id: 'moon_pool',
    text: (s) => T([
      text(locale)('story155'),
      '',
      text(locale)('story156'),
      s.flags.moon_blessed ? text(locale)('story157') : text(locale)('story158'),
    ]),
    choices: [
      { id: 'align_chart', label: text(locale)('story159'), requires: (s) => s.inventory.includes('star_chart') && !s.flags.moon_blessed },
      { id: 'dive_shrine', label: text(locale)('story160'), requires: (s) => s.flags.moon_blessed },
      { id: 'back_crystal', label: text(locale)('story161') },
    ],
  },

  sunken_shrine: {
    id: 'sunken_shrine',
    text: T([
      text(locale)('story162'),
      '',
      text(locale)('story163'),
    ]),
    choices: [
      { id: 'ritual_star_keeper', label: text(locale)('story164'), requires: (s) => s.inventory.includes('moon_shard') && s.inventory.includes('star_chart') && s.flags.spirit_met },
      { id: 'back_moon_pool', label: text(locale)('story165') },
    ],
  },

  observatory: {
    id: 'observatory',
    text: T([
      text(locale)('story166'),
      '',
      text(locale)('story167'),
    ]),
    choices: [
      { id: 'craft_compass', label: text(locale)('story168'), requires: (s) => !s.inventory.includes('compass') },
      { id: 'back_tower', label: text(locale)('story23') },
    ],
  },

  sealed_gates: {
    id: 'sealed_gates',
    text: T([
      text(locale)('story169'),
      '',
      text(locale)('story170'),
    ]),
    choices: [
      { id: 'open_gates', label: text(locale)('story171'), requires: (s) => s.inventory.includes('spirit_bell') && s.inventory.includes('compass') && s.inventory.includes('key') },
      { id: 'back_crypt', label: text(locale)('story132') },
    ],
  },

  vault: {
    id: 'vault',
    text: (s) => T([
      text(locale)('story172'),
      '',
      text(locale)('story173'),
      s.flags.knows_sequence ? text(locale)('story174') : text(locale)('story175'),
    ]),
    choices: [
      { id: 'seq_light_shadow_door', label: text(locale)('story176'), style: 'primary' },
      { id: 'seq_door_light_shadow', label: text(locale)('story177') },
      { id: 'seq_shadow_door_light', label: text(locale)('story178') },
      { id: 'back_crypt', label: text(locale)('story132') },
    ],
  },

  vault_open: {
    id: 'vault_open',
    text: (s) => T([
      text(locale)('story179'),
      '',
      s.flags.amulet_upgraded ? text(locale)('story180') : text(locale)('story181'),
    ]),
    choices: [
      { id: 'descend_throne', label: text(locale)('story182') },
      { id: 'take_treasure_now', label: text(locale)('story183') },
      { id: 'back_crypt', label: text(locale)('story132') },
    ],
  },

  throne_room: {
    id: 'throne_room',
    text: (s) => {
      const ready = s.flags.whisper_lore && s.flags.amulet_upgraded && s.flags.spirit_met;
      return T([
        text(locale)('story184'),
        '',
        ready ? text(locale)('story185') : text(locale)('story186'),
      ]);
    },
    choices: [
      {
        id: 'ascend',
        label: text(locale)('story187'),
        style: 'primary',
        requires: (s) => s.flags.whisper_lore && s.flags.amulet_upgraded && s.flags.spirit_met && s.inventory.includes('scroll'),
      },
      { id: 'ascend_mask', label: text(locale)('story188'), requires: (s) => s.inventory.includes('masquerade_mask') },
      { id: 'claim_crown', label: text(locale)('story189'), style: 'danger' },
      { id: 'retreat_throne', label: text(locale)('story190') },
    ],
  },

  // —— 终局 ——
  treasure: { id: 'treasure', terminal: true, text: T([text(locale)('story191'), '', text(locale)('story192')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  ascension: { id: 'ascension', terminal: true, text: T([text(locale)('story194'), '', text(locale)('story195')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  wisdom: { id: 'wisdom', terminal: true, text: T([text(locale)('story196'), '', text(locale)('story197')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  curse: { id: 'curse', terminal: true, text: T([text(locale)('story198'), '', text(locale)('story199')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  escape: { id: 'escape', terminal: true, text: T([text(locale)('story200'), '', text(locale)('story201')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  defeat: { id: 'defeat', terminal: true, text: T([text(locale)('story202'), '', text(locale)('story203')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  coward: { id: 'coward', terminal: true, text: T([text(locale)('story204'), '', text(locale)('story205')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  hermit: { id: 'hermit', terminal: true, text: T([text(locale)('story206'), '', text(locale)('story207')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  redemption: { id: 'redemption', terminal: true, text: T([text(locale)('story208'), '', text(locale)('story209')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  drowned: { id: 'drowned', terminal: true, text: T([text(locale)('story210'), '', text(locale)('story211')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  spider: { id: 'spider', terminal: true, text: T([text(locale)('story212'), '', text(locale)('story213')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  labyrinth: { id: 'labyrinth', terminal: true, text: T([text(locale)('story214'), '', text(locale)('story215')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  star_keeper: { id: 'star_keeper', terminal: true, text: T([text(locale)('story216'), '', text(locale)('story217')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  mask_king: { id: 'mask_king', terminal: true, text: T([text(locale)('story218'), '', text(locale)('story219')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  merchant: { id: 'merchant', terminal: true, text: T([text(locale)('story220'), '', text(locale)('story221')]), choices: [{ id: 'restart', label: text(locale)('story193'), style: 'primary' }] },
  };
}

const text = createTranslator({ "zh-CN": localeZhCN["story-scenes"], en: localeEn["story-scenes"] });

export const SCENES = createScenes('zh-CN');
const EN_SCENES = createScenes('en');

export function sceneCatalog(locale: Locale = 'zh-CN'): Readonly<Record<string, Scene>> {
  return locale === 'en' ? EN_SCENES : SCENES;
}

export function countScenes(): { total: number; playable: number; terminals: number } {
  const all = Object.values(SCENES);
  const terminals = all.filter((s) => s.terminal).length;
  return { total: all.length, playable: all.length - terminals, terminals };
}
