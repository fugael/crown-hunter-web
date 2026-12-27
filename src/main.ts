import './ui/fonts';
import './ui/theme.css';

import {
  type ArenaAudioBridge,
  createArenaAudioBridge,
} from './audio/ArenaAudioBridge';
import type { AudioChannel } from './audio/AudioEngine';
import { isValidSfxId } from './audio/SfxLibrary';
import type { ArenaSnapshot } from './core/ArenaSimulation';
import {
  computeDefeatInsight,
  createOnboardingDirector,
} from './core/onboarding/OnboardingDirector';
import type { AudioAndDisplaySettings } from './core/save/SaveManager';
import openingCutsceneRaw from './data/cutscenes/c01_opening.json';
import act1EndCutsceneRaw from './data/cutscenes/c02_act1_end.json';
import {
  type ArenaController,
  type ArenaLaunchContext,
  createArenaController,
  shouldPersistArenaOutcome,
} from './render/ArenaController';
import {
  type CutsceneDirector,
  createCutsceneDirector,
} from './render/CutsceneDirector';
import { type DioramaScene, createDioramaScene } from './render/DioramaScene';
import { type AppShell, createAppShell } from './ui/AppShell';
import { type ArenaHud, createArenaHud } from './ui/ArenaHud';
import { createBrowserStorageAdapter } from './ui/BrowserStorageAdapter';
import {
  type CalligraphicReticle,
  createCalligraphicReticle,
} from './ui/CalligraphicReticle';
import { type CampUI, createCampUI } from './ui/CampUI';
import { type CampaignMapUI, createCampaignMapUI } from './ui/CampaignMapUI';
import {
  type FieldNotebookUI,
  createFieldNotebookUI,
} from './ui/FieldNotebookUI';
import {
  type InkTransitionOverlay,
  createInkTransitionOverlay,
} from './ui/InkTransitionOverlay';
import { type LoreCardUI, createLoreCardUI } from './ui/LoreCardUI';
import { type MainMenuUI, createMainMenuUI } from './ui/MainMenuUI';
import { type PauseMenuUI, createPauseMenuUI } from './ui/PauseMenuUI';
import {
  type SettingsModal,
  createSettingsModal,
} from './ui/SettingsModal';
import {
  type TranslationKey,
  getLocale,
  setLocale,
  subscribeLocale,
  t,
} from './ui/i18n';

const app = document.querySelector<HTMLDivElement>('#app');
const bootParams = new URLSearchParams(window.location.search);
const isRigLabMode =
  bootParams.get('riglab') === '1' || bootParams.get('riglab') === 'true';

if (app && isRigLabMode) {
  void import('./render/RigLabPreview').then(({ mountRigLabPreview }) => {
    mountRigLabPreview(app);
  });
}

if (app && !isRigLabMode) {
  const baseUrl = import.meta.env.BASE_URL || '/';
  document.documentElement.style.setProperty(
    '--ch-url-border',
    `url('${baseUrl}assets/sprites/border.png')`,
  );
  document.documentElement.style.setProperty(
    '--ch-url-button-border',
    `url('${baseUrl}assets/sprites/button-border.png')`,
  );

  const stage = document.createElement('div');
  stage.className = 'ch-stage';
  app.replaceChildren(stage);

  let diorama: DioramaScene | null = null;
  let hud: ArenaHud | null = null;
  let reticle: CalligraphicReticle | null = null;
  let audio: ArenaAudioBridge | null = null;
  let controller: ArenaController | null = null;
  let cutsceneDirector: CutsceneDirector | null = null;
  let mainMenu: MainMenuUI | null = null;
  let campaignMap: CampaignMapUI | null = null;
  let campUI: CampUI | null = null;
  let notebookUI: FieldNotebookUI | null = null;
  let loreCardUI: LoreCardUI | null = null;
  let pauseMenuUI: PauseMenuUI | null = null;
  let settingsModal: SettingsModal | null = null;
  let rafId = 0;

  const shell: AppShell = createAppShell(createBrowserStorageAdapter());

  // Restore saved locale before mounting UI screens
  setLocale(shell.getSettings().locale);
  document.documentElement.lang = getLocale();

  try {
    diorama = createDioramaScene(stage);
  } catch {
    const fallback = document.createElement('div');
    fallback.className = 'ch-webgl-fallback';
    fallback.textContent = t('debug.webglFallback');
    stage.append(fallback);
  }

  if (diorama) {
    const activeDiorama = diorama;
    audio = createArenaAudioBridge({
      initialVolumes: {
        master: shell.getSettings().masterVolume,
        sfx: shell.getSettings().sfxVolume,
        ambience: shell.getSettings().ambienceVolume,
        voice: shell.getSettings().voiceVolume,
      },
      initialMuted: shell.getSettings().muted,
    });
    const activeAudio = audio;

    hud = createArenaHud(stage);
    hud.setUseExternalVictoryCard(true);
    hud.setVisible(false);

    reticle = createCalligraphicReticle(stage);
    reticle.setEnabled(false);

    const inkTransition: InkTransitionOverlay =
      createInkTransitionOverlay(stage);

    const formatArenaChapter = (nodeId: number) => {
      const clampedNode = Math.max(1, Math.min(4, Math.floor(nodeId)));
      return {
        title: t('transition.chapterFormat', { node: clampedNode }),
        subtitle: t(`node.${clampedNode}.name` as TranslationKey),
        whisper: t(`transition.whisper.${clampedNode}` as TranslationKey),
      };
    };

    const showLocalizedWhisper = (localeKey: string, durationSec: number): void => {
      const key = localeKey as TranslationKey;
      hud?.showWhisper(t(key), durationSec, { key });
    };

    const buildLaunchContext = (nodeId: number): ArenaLaunchContext => {
      const snap = shell.getCampaignSnapshot();
      const stolenHere =
        snap.stolenRelicState && snap.stolenRelicState.nodeId === nodeId
          ? snap.stolenRelicState.relicId
          : null;
      return {
        unlockedBows: snap.unlockedBowIds,
        disruptorUnlocked: snap.disruptorUnlocked,
        equippedRelicIds: snap.equippedRelicIds,
        upgradedRelicIds: snap.upgradedRelicIds,
        stolenRelicId: stolenHere,
        corruptionLevel: snap.corruptionLevel,
        ironSealCount: snap.ironSealCount,
        consecutiveNodeLosses: snap.consecutiveLossesByNode[String(nodeId)] ?? 0,
        enableParryShowcase:
          onboardingDirector.isEnabled() &&
          !onboardingDirector.isLessonCompleted('focus_parry'),
      };
    };

    const applyAudioAndDisplaySettings = (next: AudioAndDisplaySettings): void => {
      const saved = shell.applySettings(next);
      activeAudio.engine.setChannelVolume('master', saved.masterVolume);
      activeAudio.engine.setChannelVolume('sfx', saved.sfxVolume);
      activeAudio.engine.setChannelVolume('ambience', saved.ambienceVolume);
      activeAudio.engine.setChannelVolume('voice', saved.voiceVolume);
      activeAudio.engine.setMuted(saved.muted);
      activeDiorama.postProcess.setEnabled(saved.shaderEnabled);
      activeDiorama.postProcess.setUniforms({
        uPaperGrainStrength: 0.052 * saved.shaderIntensity,
        uLineBoilStrength: 0.0014 * saved.shaderIntensity,
        uVignetteStrength: 0.28 * saved.shaderIntensity,
      });
      controller?.setScreenShakeIntensity(saved.screenShakeIntensity);
      onboardingDirector.setEnabled(saved.tutorialsEnabled);
    };

    let isArenaPaused = false;
    let isSandboxPreview = false;
    let launchedAsPreviewOnly = false;
    let lastPointerX = typeof window !== 'undefined' ? window.innerWidth * 0.5 : 640;
    let lastPointerY = typeof window !== 'undefined' ? window.innerHeight * 0.5 : 360;
    let lastArenaSnapshot: ArenaSnapshot | null = null;
    let runHadArmorRicochet = false;
    let runBossEverDeafened = false;
    const resetArenaRunTelemetry = (): void => {
      lastArenaSnapshot = null;
      runHadArmorRicochet = false;
      runBossEverDeafened = false;
      hud?.setDefeatInsight(null);
    };

    const cueScreenOut = { x: 0, y: 0 };
    const onboardingDirector = createOnboardingDirector({
      completedLessons: shell.getCompletedLessons(),
      tutorialsEnabled: shell.getSettings().tutorialsEnabled,
      onLessonCompleted: (lessonId) => {
        if (
          shouldPersistArenaOutcome(
            isSandboxPreview,
            Boolean(controller?.isUnlockAllForPlaytest()),
          )
        ) {
          shell.markLessonCompleted(lessonId);
        }
      },
    });
    const onTrackPointer = (event: PointerEvent): void => {
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
    };
    window.addEventListener('pointermove', onTrackPointer, { passive: true });

    const buildPreviewLaunchContext = (nodeId: number): ArenaLaunchContext => ({
      unlockedBows: nodeId >= 3 ? ['hunter', 'bone'] : ['hunter'],
      disruptorUnlocked: nodeId >= 2,
      equippedRelicIds: [],
      upgradedRelicIds: [],
      stolenRelicId: null,
      corruptionLevel: 0,
      ironSealCount: shell.getCampaignSnapshot().ironSealCount,
      enableParryShowcase:
        onboardingDirector.isEnabled() &&
        !onboardingDirector.isLessonCompleted('focus_parry'),
    });

    const retryActiveArena = (nodeId?: number): void => {
      const targetNodeId = nodeId ?? controller?.getCurrentNodeId() ?? 1;
      void inkTransition.runTransition({
        kind: 'retry',
        onMidpoint: () => {
          isArenaPaused = false;
          pauseMenuUI?.close();
          hud?.setDefeatDetails(null);
          hud?.setMicroCue(null);
          resetArenaRunTelemetry();
          onboardingDirector.beginNode(targetNodeId);
          controller?.retry(
            isSandboxPreview
              ? buildPreviewLaunchContext(targetNodeId)
              : buildLaunchContext(targetNodeId),
          );
          controller?.setPaused(false);
          activeAudio.setPaused(false);
          reticle?.setEnabled(shell.getScreen() === 'arena');
        },
      });
    };

    const setArenaPaused = (paused: boolean): void => {
      if (isArenaPaused === paused) return;
      isArenaPaused = paused;
      controller?.setPaused(paused);
      reticle?.setEnabled(!paused && shell.getScreen() === 'arena');
      activeAudio.setPaused(paused);
      if (paused) {
        pauseMenuUI?.open();
      } else {
        pauseMenuUI?.close();
      }
    };

    const hideAllPrimaryScreens = (): void => {
      mainMenu?.hide();
      campaignMap?.hide();
      campUI?.hide();
      loreCardUI?.hide();
      pauseMenuUI?.close();
      notebookUI?.close(true);
      settingsModal?.close();
      hud?.setVisible(false);
      reticle?.setEnabled(false);
      activeAudio.setOverlayDucking(false);
    };

    const openMainMenu = (): void => {
      setArenaPaused(false);
      isSandboxPreview = false;
      cutsceneDirector?.cancel();
      hideAllPrimaryScreens();
      controller?.setPaused(true);
      shell.setScreen('main_menu');
      activeAudio.enterScene('main_menu');
      mainMenu?.show({
        hasSave: shell.hasExistingSave(),
        unlockedIronQuiverMode: shell.getCampaignSnapshot().unlockedIronQuiverMode,
      });
    };

    const openCampaignMap = (): void => {
      setArenaPaused(false);
      isSandboxPreview = false;
      cutsceneDirector?.cancel();
      hideAllPrimaryScreens();
      controller?.setPaused(true);
      shell.setScreen('campaign_map');
      const snap = shell.getCampaignSnapshot();
      activeAudio.enterScene('campaign_map', {
        hasInfested: snap.infestedNodeIds.length > 0,
      });
      campaignMap?.show(snap, shell.hasUnreadNotebookEntries());
    };

    const openCamp = (): void => {
      setArenaPaused(false);
      isSandboxPreview = false;
      hideAllPrimaryScreens();
      controller?.setPaused(true);
      shell.setScreen('camp');
      activeAudio.enterScene('camp');
      campUI?.show(shell.getCampaignSnapshot());
    };

    const enterArenaNode = (nodeId: number, sandboxMode = false): void => {
      const effectiveSandbox =
        sandboxMode || Boolean(controller?.isUnlockAllForPlaytest());
      if (!effectiveSandbox) {
        if (nodeId > 4) {
          return;
        }
        const unlocked = shell.getCampaignSnapshot().unlockedNodeIds;
        if (!unlocked.includes(nodeId)) {
          return;
        }
      }
      setArenaPaused(false);
      launchedAsPreviewOnly = sandboxMode;
      isSandboxPreview = effectiveSandbox;
      cutsceneDirector?.cancel();
      hideAllPrimaryScreens();
      shell.setScreen('arena');
      activeAudio.enterScene('arena');
      hud?.setDefeatDetails(null);
      hud?.setMicroCue(null);
      resetArenaRunTelemetry();
      onboardingDirector.beginNode(nodeId);
      hud?.setUseExternalVictoryCard(!effectiveSandbox);
      hud?.setNodeSelectorVisible(effectiveSandbox);
      hud?.setUnlockedNodeIds(
        effectiveSandbox ? null : shell.getCampaignSnapshot().unlockedNodeIds,
      );
      hud?.setVisible(true);
      reticle?.setEnabled(true);
      controller?.switchNode(
        nodeId,
        effectiveSandbox
          ? buildPreviewLaunchContext(nodeId)
          : buildLaunchContext(nodeId),
      );
      controller?.setPaused(false);
    };

    const playCutsceneScript = (
      rawScript: unknown,
      onFinishCallback: (handoffNodeId: number | null) => void,
    ): void => {
      setArenaPaused(false);
      hideAllPrimaryScreens();
      controller?.setPaused(true);
      shell.setScreen('cutscene');
      activeAudio.enterScene('cutscene');
      cutsceneDirector?.play(rawScript, {
        onCinematicCue: (cue) => {
          activeAudio.engine.unlock();
          if (cue === 'beat1_charcoal') {
            activeAudio.sfx.play('ui_charcoal_draw', {
              volumeScale: 0.72,
              playbackRate: 0.88,
              reverbSend: 0.28,
            });
          } else if (cue === 'beat2_awake') {
            activeAudio.sfx.play('hunter_damage', {
              volumeScale: 0.28,
              playbackRate: 0.52,
              reverbSend: 0.42,
            });
            const gustBuf = activeAudio.engine.getCachedBuffer(
              'ambience/wind_gust_swell.ogg',
            );
            if (gustBuf) {
              activeAudio.engine.playBuffer(gustBuf, {
                bus: 'ambience',
                volume: 0.54,
                playbackRate: 0.92,
                reverbSend: 0.26,
              });
            }
          } else if (cue === 'beat3_crows') {
            activeAudio.crowVoice.playPhrase({
              dryWet: 1.0,
              semitoneShift: 2.2,
              pan: 0.28,
              volumeScale: 0.86,
            });
          } else if (cue === 'beat4_bowstring') {
            activeAudio.sfx.startDrawCreak(0.0);
            activeAudio.sfx.updateDrawCreak(0.85, 0.0);
          }
        },
        onCancelAudio: () => {
          activeAudio.sfx.stopDrawCreak();
        },
        onPlaySfx: (id, filterPreset) => {
          activeAudio.engine.unlock();
          if (!isValidSfxId(id)) return;
          if (filterPreset === 'muffled') {
            activeAudio.sfx.play(id, {
              volumeScale: 0.58,
              playbackRate: 0.9,
              reverbSend: 0.34,
            });
          } else {
            activeAudio.sfx.play(id);
          }
        },
        onPlayVoice: (params) => {
          activeAudio.engine.unlock();
          activeAudio.crowVoice.playPhrase({
            dryWet: params.dryWet,
            semitoneShift: params.semitoneShift,
            syllables: params.syllables,
          });
        },
        onFinish: (result) => {
          activeAudio.sfx.stopDrawCreak();
          onFinishCallback(result.handoffNodeId);
        },
      });
    };

    const enterArenaWithTransition = (nodeId: number, sandboxMode = false): void => {
      const effectiveSandbox =
        sandboxMode || Boolean(controller?.isUnlockAllForPlaytest());
      if (!effectiveSandbox) {
        if (nodeId > 4) return;
        if (!shell.getCampaignSnapshot().unlockedNodeIds.includes(nodeId)) return;
      }
      const chapter = formatArenaChapter(nodeId);
      void inkTransition.runTransition({
        kind: 'arena',
        title: chapter.title,
        subtitle: chapter.subtitle,
        whisper: chapter.whisper,
        onMidpoint: () => {
          enterArenaNode(nodeId, sandboxMode);
        },
      });
    };

    const runScreenTransition = (onMidpoint: () => void): void => {
      void inkTransition.runTransition({ kind: 'screen', onMidpoint });
    };

    const playPreludeCutscene = (onCompleteNodeId = 1, previewOnly = false): void => {
      playCutsceneScript(openingCutsceneRaw, (handoffNodeId) => {
        enterArenaWithTransition(handoffNodeId ?? onCompleteNodeId, previewOnly);
      });
    };

    const openNotebook = (): void => {
      const snap = shell.getCampaignSnapshot();
      activeAudio.playPageTurn();
      activeAudio.setOverlayDucking(true);
      notebookUI?.open(snap.discoveredNotebookEntries, shell.getSeenNotebookCount());
      shell.markNotebookSeen();
      if (campaignMap?.isVisible()) {
        campaignMap.show(shell.getCampaignSnapshot(), false);
      }
    };

    controller = createArenaController(activeDiorama, {
      initialNodeId: 1,
      unlockAllForPlaytest: false,
      audio: activeAudio,
      onWhisper: showLocalizedWhisper,
      onRetryRequested: (nodeId) => {
        retryActiveArena(nodeId);
      },
      onOnboardingAction: (action) => {
        if (action === 'armor_ricochet') {
          runHadArmorRicochet = true;
        } else if (action === 'boss_deafened') {
          runBossEverDeafened = true;
        }
        onboardingDirector.recordAction(action);
      },
      onSnapshot: (snapshot, meta) => {
        lastArenaSnapshot = snapshot;
        if (snapshot.boss?.isDeafened) {
          runBossEverDeafened = true;
        }
        hud?.update(snapshot, meta);
        reticle?.update(
          snapshot,
          meta?.recoveryLockRatio ?? snapshot.recoveryLockRatio,
        );
        if (
          shell.getScreen() !== 'arena' ||
          isArenaPaused ||
          snapshot.outcome !== 'ongoing'
        ) {
          hud?.setMicroCue(null);
          return;
        }
        const lanternHazard =
          snapshot.hazards.find((h) => h.kind === 'lantern') ?? null;
        const cue = onboardingDirector.step(1 / 60, {
          nodeId: controller?.getCurrentNodeId() ?? 1,
          elapsedSec: snapshot.elapsedSimTime,
          isDrawing: snapshot.charge.isDrawing,
          steelArrows: snapshot.quiver.steelArrows,
          activeBowId: snapshot.activeBowId,
          disruptorUnlocked: snapshot.disruptor.unlocked,
          disruptorReady: snapshot.disruptor.ready,
          crows: snapshot.crows.map((c) => ({
            id: c.id,
            x: c.x,
            y: c.y,
            aiState: c.aiState,
            timeToImpactSec: c.timeToImpactSec,
            embeddedCount: snapshot.embeddedCounts[c.id] ?? 0,
          })),
          funerals: snapshot.funerals.map((f) => ({ x: f.x, y: f.y })),
          lantern: lanternHazard
            ? {
                x: lanternHazard.x,
                y: lanternHazard.y,
                triggered: lanternHazard.triggered,
              }
            : null,
          boss: snapshot.boss
            ? {
                active: snapshot.boss.active,
                isDeafened: snapshot.boss.isDeafened,
                bellX: snapshot.boss.bellX,
                bellY: snapshot.boss.bellY,
              }
            : null,
        });
        if (!cue) {
          hud?.setMicroCue(null);
          return;
        }
        let screenX: number | undefined;
        let screenY: number | undefined;
        if (cue.anchor === 'reticle') {
          screenX = lastPointerX;
          screenY = lastPointerY + 48;
        } else if (
          cue.anchor === 'world' &&
          cue.worldX !== undefined &&
          cue.worldY !== undefined &&
          controller?.projectWorldToScreen(cue.worldX, cue.worldY, cueScreenOut)
        ) {
          screenX = cueScreenOut.x;
          screenY = cueScreenOut.y;
        }
        hud?.setMicroCue({
          lessonId: cue.lessonId,
          text: t(cue.i18nKey as TranslationKey),
          keyBadge: cue.keyBadge,
          anchor: cue.anchor,
          screenX,
          screenY,
          accent: cue.accent,
        });
      },
      onOutcome: ({ nodeId, outcome }) => {
        if (shell.getScreen() !== 'arena') return;
        if (outcome === 'defeat' && lastArenaSnapshot) {
          const insight = computeDefeatInsight({
            nodeId,
            currentWaveIndex: lastArenaSnapshot.wave.currentWaveIndex,
            totalWaves: lastArenaSnapshot.wave.totalWaves,
            remainingCrowsInArena: lastArenaSnapshot.crows.length,
            pendingWaveSpawns: lastArenaSnapshot.wave.pendingSpawnsCount,
            steelArrows: lastArenaSnapshot.quiver.steelArrows,
            hadArmorRicochet: runHadArmorRicochet,
            lanternUntriggered: lastArenaSnapshot.hazards.some(
              (h) => h.kind === 'lantern' && !h.triggered,
            ),
            boss: lastArenaSnapshot.boss
              ? {
                  active: lastArenaSnapshot.boss.active,
                  hp: lastArenaSnapshot.boss.hp,
                  maxHp: lastArenaSnapshot.boss.maxHp,
                  everDeafened: runBossEverDeafened,
                }
              : null,
          });
          hud?.setDefeatInsight({
            nearMissKey: insight.nearMissKey as TranslationKey,
            nearMissParams: insight.nearMissParams,
            isCloseCall: insight.isCloseCall,
            tipKey: insight.tipKey as TranslationKey,
          });
        }
        const canPersist = shouldPersistArenaOutcome(
          isSandboxPreview,
          Boolean(controller?.isUnlockAllForPlaytest()),
        );
        if (!canPersist) {
          if (outcome === 'victory') {
            controller?.setPaused(true);
            reticle?.setEnabled(false);
          } else {
            hud?.setDefeatDetails(t('lore.defeatRetryHint'), {
              key: 'lore.defeatRetryHint',
            });
          }
          return;
        }
        if (outcome === 'victory') {
          const result = shell.recordArenaVictory(nodeId);
          const postSnap = shell.getCampaignSnapshot();
          const victoryCardOptions = {
            camp1Unlocked:
              postSnap.unlockedCampIds.includes(1) &&
              !postSnap.clearedNodeIds.includes(4),
            nextNodeUnlocked:
              nodeId < 4 && postSnap.unlockedNodeIds.includes(nodeId + 1),
            ironSealCount: postSnap.ironSealCount,
            maxIronSeals: postSnap.maxIronSeals,
          };
          controller?.setPaused(true);
          reticle?.setEnabled(false);
          if (nodeId === 4) {
            // F56: Act I Boss I defeated -> seamless Sinematik 2 -> Act I Victory Card & Act II Map
            playCutsceneScript(act1EndCutsceneRaw, () => {
              shell.setScreen('lore_card');
              activeAudio.enterScene('campaign_map', {
                hasInfested: postSnap.infestedNodeIds.length > 0,
              });
              activeAudio.setOverlayDucking(true);
              loreCardUI?.showVictory(result, victoryCardOptions);
            });
          } else {
            activeAudio.enterScene('campaign_map', {
              hasInfested: postSnap.infestedNodeIds.length > 0,
            });
            activeAudio.setOverlayDucking(true);
            loreCardUI?.showVictory(result, victoryCardOptions);
          }
        } else {
          const defeat = shell.recordArenaDefeat(nodeId);
          if (defeat.stolenRelicId) {
            const relicName = t(
              `relic.${defeat.stolenRelicId}.name` as TranslationKey,
            );
            hud?.setDefeatDetails(
              t('lore.defeatRelicStolen', { relic: relicName }),
              { key: 'lore.defeatRelicStolen', params: { relic: relicName } },
            );
          } else if (defeat.infestedNodeId !== null) {
            hud?.setDefeatDetails(
              t('lore.defeatNodeInfested', { node: defeat.infestedNodeId }),
              {
                key: 'lore.defeatNodeInfested',
                params: { node: defeat.infestedNodeId },
              },
            );
          } else {
            hud?.setDefeatDetails(t('lore.defeatRetryHint'), {
              key: 'lore.defeatRetryHint',
            });
          }
        }
      },
      onRelicRecovered: (relicId) => {
        if (
          !shouldPersistArenaOutcome(
            isSandboxPreview,
            Boolean(controller?.isUnlockAllForPlaytest()),
          )
        ) {
          return;
        }
        shell.recordMidCombatRelicRecovery();
        const relicName = t(`relic.${relicId}.name` as TranslationKey);
        hud?.showWhisper(t('lore.recoveredRelic', { relic: relicName }), 3.4);
      },
    });

    // Mount all F45-F50 screens
    cutsceneDirector = createCutsceneDirector(stage);

    mainMenu = createMainMenuUI(stage, {
      onContinue: () => {
        runScreenTransition(() => {
          shell.continueExpedition();
          openCampaignMap();
        });
      },
      onNewGame: () => {
        runScreenTransition(() => {
          shell.startNewExpedition();
          playPreludeCutscene(1, false);
        });
      },
      onPlayPrelude: () => {
        runScreenTransition(() => {
          playPreludeCutscene(1, true);
        });
      },
      onToggleLocale: (nextLocale) => {
        shell.applySettings({ ...shell.getSettings(), locale: nextLocale });
      },
      onOpenSettings: () => {
        settingsModal?.open(shell.getSettings());
      },
    });

    campaignMap = createCampaignMapUI(stage, {
      onEnterNode: (nodeId) => {
        enterArenaWithTransition(nodeId);
      },
      onOpenCamp: () => {
        runScreenTransition(() => {
          openCamp();
        });
      },
      onOpenNotebook: () => {
        openNotebook();
      },
      onBackToMenu: () => {
        runScreenTransition(() => {
          openMainMenu();
        });
      },
      onToggleEquipRelic: (relicId) => {
        const snap = shell.getCampaignSnapshot();
        const changed = snap.equippedRelicIds.includes(relicId)
          ? shell.unequipRelic(relicId)
          : shell.equipRelic(relicId);
        if (changed) {
          activeAudio.playRelicEquip();
        }
        campaignMap?.show(
          shell.getCampaignSnapshot(),
          shell.hasUnreadNotebookEntries(),
        );
      },
    });

    campUI = createCampUI(stage, {
      onEquipRelic: (relicId) => {
        if (shell.equipRelic(relicId)) {
          activeAudio.playRelicEquip();
        }
        campUI?.show(shell.getCampaignSnapshot());
      },
      onUnequipRelic: (relicId) => {
        if (shell.unequipRelic(relicId)) {
          activeAudio.playRelicEquip();
        }
        campUI?.show(shell.getCampaignSnapshot());
      },
      onUpgradeRelic: (relicId) => {
        if (shell.upgradeRelic(relicId)) {
          activeAudio.playRelicUpgrade();
        }
        campUI?.show(shell.getCampaignSnapshot());
      },
      onCamp1Choice: (choice) => {
        activeAudio.playCampRaven();
        activeAudio.playCharcoalDraw();
        shell.resolveCamp1Choice(choice);
        campUI?.show(shell.getCampaignSnapshot());
      },
      onYarimSesChoice: (choice) => {
        activeAudio.playCampRaven();
        activeAudio.playCharcoalDraw();
        shell.resolveYarimSesChoice(choice);
        campUI?.show(shell.getCampaignSnapshot());
      },
      onBackToMap: () => {
        runScreenTransition(() => {
          openCampaignMap();
        });
      },
    });

    loreCardUI = createLoreCardUI(stage, {
      onReturnMap: () => {
        runScreenTransition(() => {
          openCampaignMap();
        });
      },
      onNextNode: (nextNodeId) => {
        enterArenaWithTransition(nextNodeId);
      },
      onOpenCamp: () => {
        runScreenTransition(() => {
          openCamp();
        });
      },
    });

    pauseMenuUI = createPauseMenuUI(stage, {
      onResume: () => {
        setArenaPaused(false);
      },
      onOpenSettings: () => {
        settingsModal?.open(shell.getSettings());
      },
      onOpenNotebook: () => {
        openNotebook();
      },
      onReturnMap: () => {
        runScreenTransition(() => {
          openCampaignMap();
        });
      },
      onMainMenu: () => {
        runScreenTransition(() => {
          openMainMenu();
        });
      },
    });

    notebookUI = createFieldNotebookUI(stage, () => {
      activeAudio.setOverlayDucking(false);
      activeAudio.playPageTurn();
    });
    settingsModal = createSettingsModal(stage, {
      onChange: (next) => {
        applyAudioAndDisplaySettings(next);
      },
      onResetTutorials: () => {
        shell.resetTutorialLessons();
        onboardingDirector.resetLessons();
        onboardingDirector.setEnabled(true);
        settingsModal?.syncSettings(shell.getSettings());
      },
    });

    // Global delegated acoustic UI click & hover foley across Menu, Map, Camp, Pause & Modals
    const onUiButtonClick = (event: MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.ch-btn, .ch-map-node, .ch-outcome-btn, .ch-cutscene-choice-btn')) {
        activeAudio.playUiClick();
      }
    };
    const onUiButtonHover = (event: PointerEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.matches('.ch-btn, .ch-map-node, .ch-outcome-btn, .ch-cutscene-choice-btn')) {
        activeAudio.playUiHover();
      }
    };
    stage.addEventListener('click', onUiButtonClick);
    stage.addEventListener('pointerenter', onUiButtonHover, true);

    hud.onSelectNode((nodeId) => {
      enterArenaWithTransition(nodeId, isSandboxPreview);
    });
    hud.onSelectBow((bowId) => {
      controller?.selectBow(bowId);
    });
    hud.onRetry(() => {
      retryActiveArena();
    });
    hud.onReturnMap(() => {
      runScreenTransition(() => {
        openCampaignMap();
      });
    });
    hud.onToggleMute(() => {
      const nextMuted = activeAudio.engine.toggleMuted();
      shell.applySettings({ ...shell.getSettings(), muted: nextMuted });
    });

    const unsubAudio = activeAudio.engine.subscribe((audioState) => {
      hud?.setMuted(audioState.muted);
    });
    hud.setMuted(activeAudio.engine.isMuted());

    // Apply initial persisted display & audio settings
    applyAudioAndDisplaySettings(shell.getSettings());

    // Start Three.js diorama & rig assets in background, paused until Arena is entered
    controller.setPaused(true);
    void controller.start().catch(() => {
      // Surface startup errors safely without crashing page shell.
    });
    openMainMenu();

    const onResize = (): void => {
      activeDiorama.resize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', onResize, { passive: true });

    // Compact Technical / Dev / Shader / Audio Strip — HIDDEN by default (toggle with F3)
    const debugStrip = document.createElement('aside');
    debugStrip.className = 'ch-debug-strip';
    debugStrip.hidden = true;

    const stripToggle = document.createElement('button');
    stripToggle.type = 'button';
    stripToggle.className = 'ch-debug-toggle';

    const onGlobalKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (event.code === 'F3') {
        event.preventDefault();
        debugStrip.hidden = !debugStrip.hidden;
        return;
      }

      if (event.code === 'Escape') {
        if (settingsModal?.isOpen()) {
          event.preventDefault();
          settingsModal.close();
          return;
        }
        if (notebookUI?.isOpen()) {
          event.preventDefault();
          notebookUI.close();
          return;
        }
        if (shell.getScreen() === 'arena' && !loreCardUI?.isVisible()) {
          event.preventDefault();
          setArenaPaused(!isArenaPaused);
          return;
        }
      }

      if (event.code === 'Tab' && !inInput) {
        const screen = shell.getScreen();
        if (
          screen === 'campaign_map' ||
          screen === 'camp' ||
          (screen === 'arena' && isArenaPaused)
        ) {
          event.preventDefault();
          if (notebookUI?.isOpen()) {
            notebookUI.close();
          } else {
            openNotebook();
          }
          return;
        }
      }

      if (
        event.code === 'KeyM' &&
        !inInput &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey
      ) {
        event.preventDefault();
        const nextMuted = activeAudio.engine.toggleMuted();
        const saved = shell.applySettings({
          ...shell.getSettings(),
          muted: nextMuted,
        });
        settingsModal?.syncSettings(saved);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);

    const panel = document.createElement('div');
    panel.className = 'ch-debug-panel';

    const metricsGrid = document.createElement('div');
    metricsGrid.className = 'ch-debug-metrics';

    const fpsLabel = document.createElement('span');
    fpsLabel.textContent = 'FPS';
    const fpsValue = document.createElement('span');
    fpsValue.className = 'ch-debug-value';
    fpsValue.textContent = '0';

    const frameLabel = document.createElement('span');
    frameLabel.textContent = t('debug.frameMs');
    const frameValue = document.createElement('span');
    frameValue.className = 'ch-debug-value';
    frameValue.textContent = '0.0';

    const callsLabel = document.createElement('span');
    callsLabel.textContent = t('debug.drawCalls');
    const callsValue = document.createElement('span');
    callsValue.className = 'ch-debug-value';
    callsValue.textContent = '0';

    metricsGrid.append(
      fpsLabel,
      fpsValue,
      frameLabel,
      frameValue,
      callsLabel,
      callsValue,
    );

    const shaderBtn = document.createElement('button');
    shaderBtn.type = 'button';
    shaderBtn.className = 'ch-debug-btn';

    const updateShaderLabel = (): void => {
      shaderBtn.textContent = activeDiorama.postProcess.isEnabled()
        ? t('debug.shaderOn')
        : t('debug.shaderOff');
    };

    shaderBtn.addEventListener('click', () => {
      const next = !activeDiorama.postProcess.isEnabled();
      applyAudioAndDisplaySettings({
        ...shell.getSettings(),
        shaderEnabled: next,
      });
      updateShaderLabel();
    });

    const devUnlockBtn = document.createElement('button');
    devUnlockBtn.type = 'button';
    devUnlockBtn.className = 'ch-debug-btn';
    const updateDevUnlockLabel = (): void => {
      devUnlockBtn.textContent = controller?.isUnlockAllForPlaytest()
        ? t('debug.unlockAllOn')
        : t('debug.unlockAllOff');
    };
    devUnlockBtn.addEventListener('click', () => {
      const next = !(controller?.isUnlockAllForPlaytest() ?? false);
      if (shell.getScreen() === 'arena') {
        const effectiveSandbox = next || launchedAsPreviewOnly;
        isSandboxPreview = effectiveSandbox;
        hud?.setUseExternalVictoryCard(!effectiveSandbox);
        hud?.setNodeSelectorVisible(effectiveSandbox);
        hud?.setUnlockedNodeIds(
          effectiveSandbox ? null : shell.getCampaignSnapshot().unlockedNodeIds,
        );
      }
      controller?.setUnlockAllForPlaytest(next);
      if (!next && shell.getScreen() === 'arena' && !launchedAsPreviewOnly) {
        const activeNode = controller?.getCurrentNodeId() ?? 1;
        controller?.switchNode(activeNode, buildLaunchContext(activeNode));
      }
      updateDevUnlockLabel();
    });

    const localeBtn = document.createElement('button');
    localeBtn.type = 'button';
    localeBtn.className = 'ch-debug-btn';

    // Channel volume controls in F3 panel
    const audioControls = document.createElement('div');
    audioControls.className = 'ch-debug-audio';

    const channelDefs: readonly {
      channel: AudioChannel;
      localeKey:
        | 'settings.masterVolume'
        | 'settings.sfxVolume'
        | 'settings.ambienceVolume'
        | 'settings.voiceVolume';
    }[] = [
      { channel: 'master', localeKey: 'settings.masterVolume' },
      { channel: 'sfx', localeKey: 'settings.sfxVolume' },
      { channel: 'ambience', localeKey: 'settings.ambienceVolume' },
      { channel: 'voice', localeKey: 'settings.voiceVolume' },
    ];

    const channelLabels: { el: HTMLSpanElement; localeKey: TranslationKey }[] = [];
    for (const def of channelDefs) {
      const row = document.createElement('label');
      row.className = 'ch-debug-slider-row';

      const textEl = document.createElement('span');
      textEl.className = 'ch-debug-slider-label';
      channelLabels.push({ el: textEl, localeKey: def.localeKey });

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = Math.round(
        activeAudio.engine.getChannelVolume(def.channel) * 100,
      ).toString();
      slider.className = 'ch-debug-slider';
      slider.addEventListener('input', () => {
        const val = Number(slider.value) / 100;
        const settingKey =
          def.channel === 'master'
            ? 'masterVolume'
            : def.channel === 'sfx'
              ? 'sfxVolume'
              : def.channel === 'ambience'
                ? 'ambienceVolume'
                : 'voiceVolume';
        const nextSettings = { ...shell.getSettings(), [settingKey]: val };
        applyAudioAndDisplaySettings(nextSettings);
        settingsModal?.syncSettings(nextSettings);
      });

      row.append(textEl, slider);
      audioControls.append(row);
    }

    // F39 Crow Voice DSP live A/B test buttons (Crow 1.0 vs Clean 0.0)
    const dspCrowBtn = document.createElement('button');
    dspCrowBtn.type = 'button';
    dspCrowBtn.className = 'ch-debug-btn';
    dspCrowBtn.addEventListener('click', () => {
      activeAudio.testCrowDsp(1.0, showLocalizedWhisper);
    });

    const dspCleanBtn = document.createElement('button');
    dspCleanBtn.type = 'button';
    dspCleanBtn.className = 'ch-debug-btn';
    dspCleanBtn.addEventListener('click', () => {
      activeAudio.testCrowDsp(0.0, showLocalizedWhisper);
    });

    // Quick Dev Jump buttons (Nodes 1..4) without corrupting save flow
    const jumpRow = document.createElement('div');
    jumpRow.className = 'ch-debug-jump-row';
    const jumpLabel = document.createElement('span');
    jumpLabel.className = 'ch-debug-slider-label';
    jumpRow.appendChild(jumpLabel);
    for (const nodeId of [1, 2, 3, 4]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ch-debug-jump-btn';
      btn.textContent = `${nodeId}`;
      btn.addEventListener('click', () => {
        enterArenaWithTransition(nodeId, true);
      });
      jumpRow.appendChild(btn);
    }

    const updateLocalizedDebugLabels = (): void => {
      document.documentElement.lang = getLocale();
      stripToggle.textContent = t('debug.panelToggle');
      frameLabel.textContent = t('debug.frameMs');
      callsLabel.textContent = t('debug.drawCalls');
      localeBtn.textContent = `${t('menu.language')}: ${getLocale().toUpperCase()}`;
      dspCrowBtn.textContent = t('debug.dspTestCrow');
      dspCleanBtn.textContent = t('debug.dspTestClean');
      jumpLabel.textContent = t('debug.jumpNode');
      for (const item of channelLabels) {
        item.el.textContent = t(item.localeKey);
      }
      updateShaderLabel();
      updateDevUnlockLabel();
    };
    localeBtn.addEventListener('click', () => {
      const nextLocale = getLocale() === 'tr' ? 'en' : 'tr';
      setLocale(nextLocale);
      shell.applySettings({ ...shell.getSettings(), locale: nextLocale });
    });
    const unsubLocale = subscribeLocale(updateLocalizedDebugLabels);
    updateLocalizedDebugLabels();

    stripToggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
    });

    panel.append(
      metricsGrid,
      shaderBtn,
      devUnlockBtn,
      localeBtn,
      jumpRow,
      audioControls,
      dspCrowBtn,
      dspCleanBtn,
    );
    debugStrip.append(stripToggle, panel);
    stage.append(debugStrip);

    let lastTimeMs = performance.now();
    let accumMs = 0;
    let frameCount = 0;

    const tick = (nowMs: number): void => {
      const dtMs = Math.max(0, Math.min(100, nowMs - lastTimeMs));
      lastTimeMs = nowMs;
      const dtSec = dtMs / 1000;

      activeAudio.stepGlobalAudio(dtSec);
      if (cutsceneDirector?.isPlaying()) {
        cutsceneDirector.update(dtSec);
      } else {
        controller?.update(dtSec);
      }

      accumMs += dtMs;
      frameCount += 1;
      if (accumMs >= 250) {
        const avgMs = accumMs / frameCount;
        const fps = avgMs > 0 ? 1000 / avgMs : 0;
        const metrics = activeDiorama.getMetrics();
        fpsValue.textContent = Math.round(fps).toString();
        frameValue.textContent = avgMs.toFixed(1);
        callsValue.textContent = metrics.drawCalls.toString();
        accumMs = 0;
        frameCount = 0;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    window.addEventListener(
      'beforeunload',
      () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onGlobalKeyDown);
        window.removeEventListener('pointermove', onTrackPointer);
        stage.removeEventListener('click', onUiButtonClick);
        stage.removeEventListener('pointerenter', onUiButtonHover, true);
        unsubLocale();
        unsubAudio();
        cutsceneDirector?.dispose();
        mainMenu?.dispose();
        campaignMap?.dispose();
        campUI?.dispose();
        notebookUI?.dispose();
        loreCardUI?.dispose();
        pauseMenuUI?.dispose();
        settingsModal?.dispose();
        controller?.dispose();
        audio?.dispose();
        reticle?.dispose();
        inkTransition.dispose();
        hud?.dispose();
        activeDiorama.dispose();
      },
      { once: true },
    );
  }
}
