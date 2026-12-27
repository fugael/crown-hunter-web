import { describe, expect, it } from 'vitest';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import {
  parseBowsConfig,
  parseCrowsConfig,
  parseCutsceneScript,
  parseEncountersConfig,
  parseRelicsConfig,
} from '../../src/core/schemas/gameDataSchemas';

const validBows = {
  version: 1,
  bows: [
    {
      id: 'hunter',
      localeKey: 'bow.hunter',
      unlockNodeId: 1,
      fullDrawTimeSec: 0.55,
      launchSpeed: 28,
      baseDamage: 25,
      headshotMultiplier: 2,
      armorBehavior: 'ricochet_20',
      pierceCount: 1,
      windSensitivity: 1,
      knockback: 1,
    },
    {
      id: 'bone',
      localeKey: 'bow.bone',
      unlockNodeId: 3,
      fullDrawTimeSec: 1.05,
      launchSpeed: 36,
      baseDamage: 48,
      headshotMultiplier: 2,
      armorBehavior: 'shatter_and_pierce',
      pierceCount: 2,
      windSensitivity: 0.35,
      knockback: 1.6,
    },
  ],
};

const validCrows = {
  version: 1,
  crows: [
    {
      id: 'carrion',
      localeKey: 'crow.carrion',
      maxHp: 40,
      damageToHunter: 1,
      hasFrontArmor: false,
      canFeint: false,
      tokenSpeedMultiplier: 1,
      spawnsMiniOnNormalDeath: 0,
      baseSpeed: 10,
      hitboxRadius: 0.55,
      headHitboxRatio: 0.35,
    },
    {
      id: 'carrier',
      localeKey: 'crow.carrier',
      maxHp: 90,
      damageToHunter: 1,
      hasFrontArmor: false,
      canFeint: false,
      tokenSpeedMultiplier: 0.85,
      spawnsMiniOnNormalDeath: 2,
      baseSpeed: 8.5,
      hitboxRadius: 0.72,
      headHitboxRatio: 0.3,
    },
  ],
};

const validRelics = {
  version: 1,
  relics: [
    {
      id: 'tarred-arrowhead',
      localeKey: 'relic.tarred_arrowhead',
      unlockSource: 'node-2',
      effectKey: 'embed_slow_bonus',
      effectValue: 0.06,
      drawbackKey: 'arrow_speed_penalty',
      drawbackValue: -0.1,
    },
    {
      id: 'charred-cloak-cord',
      localeKey: 'relic.charred_cloak_cord',
      unlockSource: 'node-7',
      effectKey: 'smoke_duration_sec',
      effectValue: 3,
      drawbackKey: 'none',
      drawbackValue: 0,
    },
  ],
};

const validEncounters = {
  version: 1,
  encounters: [
    {
      nodeId: 1,
      act: 1,
      localeKey: 'node.1',
      mirrorHorizontal: false,
      maxActiveTokens: 1,
      windEnabled: false,
      fogVisibility: 1,
      interactiveHazards: [],
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 3, intervalSec: 0.8 }],
        },
      ],
      unlockBowId: 'hunter',
      unlockDisruptor: false,
    },
    {
      nodeId: 4,
      act: 1,
      localeKey: 'node.4',
      mirrorHorizontal: true,
      maxActiveTokens: 2,
      windEnabled: false,
      fogVisibility: 0.9,
      interactiveHazards: ['lantern'],
      waves: [
        {
          delaySec: 0.5,
          spawns: [{ crowId: 'armored', count: 2, intervalSec: 1.2 }],
        },
      ],
      bossId: 'blind_bell',
      unlockDisruptor: false,
      rewardRelicId: 'cracked-bell-shard',
    },
  ],
};

const validCutscene = {
  version: 1,
  id: 'c01_opening',
  skippable: true,
  commands: [
    {
      type: 'showLayer',
      asset: 'lore-000',
      zDepth: 0,
      opacity: 1,
      durationSec: 1.5,
    },
    {
      type: 'tweenCamera',
      x: 0,
      y: 1.2,
      z: 6,
      durationSec: 2,
      easing: 'easeInOut',
    },
    {
      type: 'inkReveal',
      maskCenterX: 0.5,
      maskCenterY: 0.5,
      durationSec: 1.2,
    },
    {
      type: 'playSfx',
      id: 'crow_whisper_01',
      filterPreset: 'crow_dsp',
    },
    {
      type: 'showSubtitle',
      i18nKey: 'app.subtitle',
      style: 'whisper',
      durationSec: 2.5,
    },
    {
      type: 'triggerChoice',
      choiceId: 'camp_1_choice',
      options: [
        { id: 'aim', i18nKey: 'menu.continue' },
        { id: 'toss', i18nKey: 'menu.newGame' },
      ],
    },
    {
      type: 'handoffToGameplay',
      targetNodeId: 1,
    },
  ],
};

describe('gameDataSchemas', () => {
  it('parses valid GDD v1.0 payloads across all 5 schema families', () => {
    expect(parseBowsConfig(validBows).bows).toHaveLength(2);
    expect(parseCrowsConfig(validCrows).crows).toHaveLength(2);
    expect(parseRelicsConfig(validRelics).relics).toHaveLength(2);
    expect(parseEncountersConfig(validEncounters).encounters).toHaveLength(2);
    expect(parseCutsceneScript(validCutscene).commands).toHaveLength(7);
  });

  it('rejects invalid bow and crow payloads', () => {
    expect(() =>
      parseBowsConfig({
        ...validBows,
        bows: [{ ...validBows.bows[0], launchSpeed: -10 }],
      }),
    ).toThrow();

    expect(() =>
      parseBowsConfig({
        ...validBows,
        bows: [{ ...validBows.bows[0], id: 'laser' }],
      }),
    ).toThrow();

    expect(() =>
      parseBowsConfig({
        ...validBows,
        bows: [validBows.bows[0], validBows.bows[0]],
      }),
    ).toThrow();

    expect(() =>
      parseCrowsConfig({
        ...validCrows,
        crows: [{ ...validCrows.crows[0], maxHp: 0 }],
      }),
    ).toThrow();

    expect(() =>
      parseCrowsConfig({
        ...validCrows,
        crows: [{ ...validCrows.crows[0], id: 'dragon' }],
      }),
    ).toThrow();

    expect(() =>
      parseCrowsConfig({
        ...validCrows,
        crows: [validCrows.crows[0], validCrows.crows[0]],
      }),
    ).toThrow();
  });

  it('rejects invalid relic, encounter, and cutscene payloads', () => {
    expect(() =>
      parseRelicsConfig({
        ...validRelics,
        relics: [{ ...validRelics.relics[0], id: 'Bad Case!' }],
      }),
    ).toThrow();

    expect(() =>
      parseRelicsConfig({
        ...validRelics,
        relics: [validRelics.relics[0], validRelics.relics[0]],
      }),
    ).toThrow();

    expect(() =>
      parseEncountersConfig({
        ...validEncounters,
        encounters: [{ ...validEncounters.encounters[0], nodeId: 13 }],
      }),
    ).toThrow();

    expect(() =>
      parseEncountersConfig({
        ...validEncounters,
        encounters: [{ ...validEncounters.encounters[0], maxActiveTokens: 5 }],
      }),
    ).toThrow();

    expect(() =>
      parseEncountersConfig({
        ...validEncounters,
        encounters: [{ ...validEncounters.encounters[0], waves: [] }],
      }),
    ).toThrow();

    expect(() =>
      parseEncountersConfig({
        ...validEncounters,
        encounters: [
          validEncounters.encounters[0],
          validEncounters.encounters[0],
        ],
      }),
    ).toThrow();

    expect(() =>
      parseCutsceneScript({
        ...validCutscene,
        commands: [{ type: 'unknownCommand' }],
      }),
    ).toThrow();

    expect(() =>
      parseCutsceneScript({
        ...validCutscene,
        commands: [
          {
            type: 'triggerChoice',
            choiceId: 'only_one',
            options: [{ id: 'a', i18nKey: 'menu.continue' }],
          },
        ],
      }),
    ).toThrow();
  });

  it('validates Paket A-1 bow/crow balance values and rejects invalid steelAmmoCost', () => {
    const bows = parseBowsConfig(bowsRaw);
    const crows = parseCrowsConfig(crowsRaw);

    const hunter = bows.bows.find((b) => b.id === 'hunter');
    const willow = bows.bows.find((b) => b.id === 'willow');
    const bone = bows.bows.find((b) => b.id === 'bone');
    const carrion = crows.crows.find((c) => c.id === 'carrion');
    const armored = crows.crows.find((c) => c.id === 'armored');

    expect(hunter?.baseDamage).toBe(22);
    expect(hunter?.fullDrawTimeSec).toBe(0.82);
    expect(hunter?.headshotMultiplier).toBe(2.2);
    expect(hunter?.steelAmmoCost).toBe(1);
    expect(hunter?.recoveryLockSec).toBe(0.22);

    expect(willow?.fullDrawTimeSec).toBe(0.32);
    expect(willow?.baseDamage).toBe(11);
    expect(willow?.steelAmmoCost).toBe(1);
    expect(willow?.recoveryLockSec).toBe(0);

    expect(bone?.fullDrawTimeSec).toBe(1.55);
    expect(bone?.baseDamage).toBe(46);
    expect(bone?.pierceCount).toBe(2);
    expect(bone?.steelAmmoCost).toBe(2);
    expect(bone?.recoveryLockSec).toBe(0.5);

    expect(carrion?.maxHp).toBe(40);
    expect(armored?.maxHp).toBe(80);

    expect(() =>
      parseBowsConfig({
        ...validBows,
        bows: [{ ...validBows.bows[0], steelAmmoCost: 0 }],
      }),
    ).toThrow();
  });
});
