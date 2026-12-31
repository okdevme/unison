import type { InjectionKey } from 'vue'
import type { Memory } from './memory'
import type { TileNotice } from './notices'
import type { Size } from '@/core/layout/geometry'
import type { ParticipantView, UiMessage } from '@/core/protocol'
import { useWindowSize } from '@vueuse/core'
import { computed, inject, provide, reactive, ref } from 'vue'
import { aspectOf, DEFAULT_RATIO } from '@/core/layout/geometry'
import { useEmbed } from '@/player/embed'
import { useMirrors } from '@/player/pictures/mirror'
import { useUnison } from '@/ui/useUnison'
import { createArrangement } from './arrangement'
import { createDialogs } from './dialogs'
import { createLayoutActions } from './layout-actions'
import { createMemory } from './memory'
import { isInactive, tileNotice } from './notices'
import { createPlayback } from './playback'
import { createSaved } from './saved'

function createPlayer() {
  /** Set when the player is mounted in the page of a video (the page player). */
  const embed = useEmbed()
  // Created last, as it needs the rest: messages come later.
  let memory: Memory
  /** This player handed its state over to another one, which takes its place: its drafts live on there. */
  const handedOff = ref(false)
  const { state, send } = useUnison({
    player: { embedded: embed?.participantId ?? null },
    onMessage: (message) => {
      if (message.type === 'handoff') {
        handedOff.value = true
        send({
          type: 'player-state',
          state: memory.snapshot(),
        })
      }
      // Only before the first state: a reconnecting player keeps its own.
      else if (message.type === 'restore' && !state.value) {
        memory.handOver(message.state)
      }
    },
  })
  const dialogs = createDialogs()

  const participants = computed(() => state.value?.participants ?? [])
  const byId = computed(() => new Map(participants.value.map(p => [p.id, p])))
  const anchor = computed(() => participants.value.find(p => p.role === 'anchor') ?? null)
  const followers = computed(() => participants.value.filter(p => p.role === 'follower'))
  const mirrors = useMirrors(() => participants.value, embed)

  const saved = createSaved()
  const { library, prefs, ready } = saved

  const mode = ref<'player' | 'edit'>('player')
  /** The slot list is open in the player: the canvas shows the slots as the editor does. */
  const slotsShown = ref(false)
  /** Slot whose card is hovered, to point out empty slots on the canvas. */
  const hoveredSlot = ref<string | null>(null)
  /**
   * The player hides its controls while idle, and with them inactive and hidden videos: Auto leaves no place for them
   * then. Set by the player mode; dragging a video hides the controls too, but keeps the places.
   */
  const collapsed = ref(false)
  const viewport = useWindowSize()
  /** The player fills the window. */
  const stage = computed<Size>(() => ({
    w: Math.max(1, viewport.width.value),
    h: Math.max(1, viewport.height.value),
  }))
  const screenAspect = aspectOf(screen.width, screen.height)

  function pictureRatio(id: string): number {
    const m = mirrors.get(id)
    return m && m.width > 0 && m.height > 0
      ? m.width / m.height
      : DEFAULT_RATIO
  }

  /** What the tile of a video shows instead of its picture, if anything. */
  function notice(id: string): TileNotice | null {
    const p = byId.value.get(id)
    return p
      ? tileNotice(p, mirrors.get(id), id === embed?.participantId)
      : null
  }

  /**
   * The video takes no part in the player right now: it doesn't follow the timeline, or its picture can't be shown
   * here. The player hides it along with the controls and fades it until hovered, unless it waits for a click.
   */
  function inactive(id: string): boolean {
    const p = byId.value.get(id)
    const told = notice(id)
    return !!p && (isInactive(p.status) || (told !== null && told !== 'blocked'))
  }

  const arrangement = createArrangement({
    library,
    byId,
    stage,
    collapsed: () => collapsed.value && mode.value === 'player',
    pictureRatio,
    inactive,
    remember: id => memory.remember(id),
  })
  memory = createMemory({
    state,
    participants,
    byId,
    anchor,
    mode,
    saved,
    arrangement,
  })
  const layoutActions = createLayoutActions({
    library,
    dialogs,
    arrangement,
    remember: memory.remember,
  })
  const playback = createPlayback({
    state,
    participants,
    anchor,
    send,
    hidden: () => collapsed.value,
  })

  async function confirmRemove(p: ParticipantView): Promise<boolean> {
    if (p.role !== 'anchor' || !followers.value.length)
      return true
    return dialogs.ask({
      title: 'Remove the main video?',
      description: 'All synced videos are removed from Unison as well.',
      action: 'Remove all',
    })
  }

  /** Show the tab of a video for a moment, so that the browser decodes its picture again. */
  function wake(id: string) {
    send({ type: 'wake', participantId: id })
  }

  function toggleSubtitles() {
    prefs.subtitles = !prefs.subtitles
    saved.persistPrefs()
  }

  const highlighted = computed(() => state.value?.highlighted ?? null)
  /** Last hover sent: the state echoes it back only later. */
  let hovering: string | null = null

  function hover(id: string | null) {
    if (id === hovering)
      return
    hovering = id
    send({ type: 'hover', participantId: id })
  }

  /** Close the embedded player, back to the page. Unsaved layouts are lost then: asked first. */
  async function close() {
    if (!embed)
      return
    if (library.hasPending && !handedOff.value) {
      const ok = await dialogs.ask({
        title: 'Close the player?',
        description: 'Unsaved layouts will be lost.',
        action: 'Close',
      })
      if (!ok)
        return
    }
    embed.close()
  }

  async function remove(id: string) {
    const p = byId.value.get(id)
    if (p && (await confirmRemove(p)))
      send({ type: 'remove', participantId: id })
  }

  // Reactive, so that templates read refs without `.value`.
  return reactive({
    state,
    send: (message: UiMessage) => send(message),
    dialogs,
    participants,
    anchor,
    followers,
    mirrors,
    embed,
    handedOff,
    library,
    prefs,
    ready,
    mode,
    slotsShown,
    hoveredSlot,
    collapsed,
    stage,
    screenAspect,
    highlighted,
    pictureRatio,
    notice,
    inactive,
    selected: arrangement.selected,
    isAuto: arrangement.isAuto,
    auto: arrangement.auto,
    layout: arrangement.layout,
    pending: arrangement.pending,
    slots: arrangement.slots,
    rows: arrangement.rows,
    canUndo: arrangement.canUndo,
    canRedo: arrangement.canRedo,
    canAddSlot: arrangement.canAddSlot,
    select: arrangement.select,
    toggleAuto: arrangement.toggleAuto,
    setRect: arrangement.setRect,
    expand: arrangement.expand,
    addSlot: arrangement.addSlot,
    removeSlot: arrangement.removeSlot,
    reorderSlots: arrangement.reorderSlots,
    setAspect: arrangement.setAspect,
    setName: arrangement.setName,
    undo: arrangement.undo,
    redo: arrangement.redo,
    swapVideos: arrangement.swapVideos,
    toggleHidden: arrangement.toggleHidden,
    canShowVideo: arrangement.canShowVideo,
    showVideo: arrangement.showVideo,
    ...layoutActions,
    ...playback,
    wake,
    toggleSubtitles,
    hover,
    remove,
    close,
  })
}

export type Player = ReturnType<typeof createPlayer>

const KEY: InjectionKey<Player> = Symbol('player')

export function providePlayer(): Player {
  const player = createPlayer()
  provide(KEY, player)
  return player
}

export function usePlayer(): Player {
  const player = inject(KEY)
  if (!player)
    throw new Error('usePlayer() outside of the player')
  return player
}
