<script setup lang="ts">
import type { Component } from 'vue'
import type { Rect } from '@/core/layout/geometry'
import type { ParticipantView } from '@/core/protocol'
import type { Mirror } from '@/player/pictures/mirror'
import type { TileNotice } from '@/player/store/notices'
import { Loader2, MonitorPause, MonitorX, MousePointerClick, Play, RotateCcw, ShieldOff, SquareArrowOutUpRight } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch, watchPostEffect } from 'vue'
import { Button } from '@/components/ui/button'
import { pictureOnPixels } from '@/core/layout/stage'
import { formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useEmbed } from '@/player/embed'
import { CopyPicture } from '@/player/pictures/copy-picture'
import { clear, place } from '@/player/pictures/frames-host'
import { pictureFor, RawPicture } from '@/player/pictures/picture'
import { useStaged } from '@/player/pictures/useStage'
import { usePlayer } from '@/player/store/player'

/** The picture of one video in its slot, with its subtitles and what keeps it from showing. */
const props = defineProps<{
  participant: ParticipantView
  mirror: Mirror | undefined
  /** Where the picture sits inside the slot, px. */
  picture: Rect
  subtitles: boolean
  highlighted: boolean
  /** Hidden by the user: faded in the editor, shown like an inactive video in the player. */
  hidden?: boolean
  /** Fills the player: no rounded corners. */
  square?: boolean
  /**
   * How an inactive video, one that takes no part in the sync right now, shows in the player: hidden, faded, or fully.
   * Unset in the editor, which only dims the picture of a video before its start or after its end.
   */
  inactive?: 'hide' | 'fade' | 'show'
}>()

const emit = defineEmits<{ wake: [], reopen: [], openPage: [], unblock: [], focus: [] }>()

const host = ref<HTMLElement>()

/** The player is in the page of this video (page player): the tile shows the video element itself. */
const embed = useEmbed()
const embedded = computed(() => props.participant.id === embed?.participantId)
let placedIn: HTMLElement | null = null
watchPostEffect(() => {
  const slot = embedded.value
    ? host.value ?? null
    : null
  if (slot === placedIn)
    return
  if (placedIn)
    embed!.release(placedIn)
  placedIn = slot
  if (slot)
    embed!.place(slot)
})
onBeforeUnmount(() => {
  if (placedIn)
    embed!.release(placedIn)
  placedIn = null
  // Before the tile goes: a frame picture taken out of the page with it would reload.
  if (host.value && !embedded.value)
    clear(host.value)
})

watchPostEffect(() => {
  if (embedded.value)
    return
  const stream = props.mirror?.stream
  const el = stream && pictureFor(stream)
  // Moved, not reinserted: a frame picture (the page player in Firefox) would reload.
  if (host.value && el && el.parentElement !== host.value)
    place(host.value, el)
  else if (host.value && !el)
    clear(host.value)
  // A copy of the video stands still when that does.
  if (el instanceof HTMLVideoElement && el.paused && !(stream instanceof CopyPicture))
    el.play().catch(() => {})
})

/** Where the picture sits, px and as shown: the tab sends a picture of that many pixels where it can. */
const box = computed(() => {
  const ratio = devicePixelRatio
  const { x, y, w, h } = pictureOnPixels(props.picture, ratio)
  return {
    x: x / ratio,
    y: y / ratio,
    w: w / ratio,
    h: h / ratio,
    width: w,
    height: h,
  }
})

// The tab sends the picture at the size it is shown at.
const tile = {}
watch([
  () => props.mirror,
  () => box.value.width,
  () => box.value.height,
], ([mirror, width, height], old) => {
  if (old?.[0] && old[0] !== mirror)
    old[0].show(tile, null)
  mirror?.show(tile, { width, height })
}, { immediate: true })
onBeforeUnmount(() => props.mirror?.show(tile, null))

/** Videos not back after this may need something done in their page (embedded players that load once clicked), ms. */
const LATE_MS = 6000

interface Notice {
  icon: Component
  spin?: boolean
  text: string
  action?: 'reopen' | 'openPage' | 'wake' | 'unblock' | 'focus'
  /** Shown instead once it takes longer than `LATE_MS`. */
  late?: Notice
}

const LATE: Notice = {
  icon: Loader2,
  spin: true,
  text: 'This takes a while: the video may have to be played in its tab first.',
  action: 'focus',
}

const NOTICES: Record<TileNotice, Notice> = {
  'closed': { icon: RotateCcw, text: 'The tab of this video is closed.', action: 'reopen' },
  'reconnecting': {
    icon: Loader2,
    spin: true,
    text: 'Reconnecting…',
    late: LATE,
  },
  'blocked': { icon: MousePointerClick, text: 'The browser needs a click to play this video.', action: 'unblock' },
  // The page can show the video itself: the player opens there.
  'protected': { icon: ShieldOff, text: 'This video is protected: it can only be watched in its tab.', action: 'openPage' },
  'cross-origin': { icon: ShieldOff, text: 'This site doesn\'t let other tabs show its video: it can only be watched in its tab.', action: 'openPage' },
  'unsupported': { icon: MonitorX, text: 'This browser can\'t show this video here: it can only be watched in its tab.', action: 'openPage' },
  'frozen': { icon: MonitorPause, text: 'The browser paused this picture while its tab is in the background.', action: 'wake' },
  'connecting': {
    icon: Loader2,
    spin: true,
    text: 'Connecting…',
    late: LATE,
  },
}

const player = usePlayer()
const kind = computed(() => player.notice(props.participant.id))
const late = ref(false)
watch(kind, (kind, _, onCleanup) => {
  late.value = false
  if (!kind || !NOTICES[kind].late)
    return
  const timer = setTimeout(() => (late.value = true), LATE_MS)
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })
const notice = computed(() => {
  const notice = kind.value && NOTICES[kind.value]
  return (late.value && notice?.late) || notice
})

const inactiveNow = computed(() => props.hidden || player.inactive(props.participant.id))

/** Why the video doesn't follow the timeline. */
const idle = computed(() => {
  const p = props.participant
  if (p.status === 'out-of-range' && p.offset !== null)
    return `Starts at ${formatTime(p.offset)}`
  if (p.status === 'finished')
    return 'Finished'
  if (p.status === 'awaiting-offset')
    return 'Awaiting input'
  if (p.status === 'paused')
    return 'Paused'
  return null
})
/** Before its start or after its end the video is held on its first or last frame: the editor dims it. */
const held = computed(() => props.participant.status === 'out-of-range' || props.participant.status === 'finished')

/** The opacities of the tile, and of the picture in it. */
const alpha = computed(() => {
  if (inactiveNow.value && props.inactive === 'hide')
    return 0
  return (props.hidden && !props.inactive) || (inactiveNow.value && props.inactive === 'fade')
    ? 0.4
    : 1
})
const dim = computed(() => !props.inactive && held.value
  ? 0.5
  : 1)

const root = ref<HTMLElement>()
/** The stage below the tiles shows the picture: the tile shows only what belongs over it. */
const staged = useStaged(() => props.participant.id, () => {
  const stream = props.mirror?.stream
  return stream instanceof RawPicture
    ? stream.id
    : null
}, () => ({
  radius: props.square
    ? 0
    : Number.parseFloat(getComputedStyle(root.value!).borderTopLeftRadius) || 0,
  alpha: alpha.value,
  dim: dim.value,
}))

const captionSize = computed(() => `${Math.min(40, Math.max(11, props.picture.h * 0.045))}px`)
</script>

<template>
  <div
    ref="root"
    :class="cn(
      'absolute overflow-hidden',
      !staged && 'bg-black',
      !square && 'rounded-lg',
      alpha === 0 && 'opacity-0',
      alpha === 0.4 && 'opacity-40',
    )"
    :style="{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }"
  >
    <!-- The video element of the page (page player) keeps its own styles: these win over the ones it's given. -->
    <div
      ref="host"
      class="size-full [&>video]:static! [&>video]:m-0! [&>video]:size-full! [&>video]:max-w-none! [&>video]:max-h-none! [&>video]:min-w-0! [&>video]:min-h-0! [&>video]:transform-none! [&>video]:border-0! [&>video]:p-0! [&>video]:bg-black! [&>video]:object-contain! [&>video]:opacity-100! [&>video]:visible! [&>video]:block! [&>video]:pointer-events-none!"
      :class="cn(dim < 1 && 'opacity-50', staged && 'invisible')"
    />

    <div
      v-if="subtitles && mirror?.subtitles && !notice"
      class="pointer-events-none absolute inset-x-[6%] bottom-[7%] text-center leading-snug font-medium whitespace-pre-line text-white"
      :style="{ fontSize: captionSize }"
    >
      <span class="rounded-[0.2em] bg-black/75 inline-block px-[0.35em] py-[0.05em]">{{ mirror.subtitles }}</span>
    </div>

    <div
      v-if="idle && !notice"
      class="text-foreground pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-0.5 text-xs font-medium backdrop-blur-sm"
    >
      {{ idle }}
    </div>

    <div
      v-if="notice"
      class="text-muted-foreground absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 p-4 text-center text-xs leading-relaxed"
    >
      <component :is="notice.icon" class="size-5 shrink-0" :class="notice.spin && 'animate-spin'" />
      <p v-if="picture.h > 90" class="max-w-64 text-balance">
        {{ notice.text }}
      </p>
      <Button v-if="notice.action === 'wake'" size="sm" variant="secondary" data-no-drag @click.stop="emit('wake')">
        Show picture
      </Button>
      <Button v-else-if="notice.action === 'unblock'" size="sm" variant="secondary" data-no-drag @click.stop="emit('unblock')">
        <Play />
        Play
      </Button>
      <Button v-else-if="notice.action === 'focus'" size="sm" variant="secondary" data-no-drag @click.stop="emit('focus')">
        Go to tab
        <SquareArrowOutUpRight />
      </Button>
      <Button v-else-if="notice.action === 'reopen'" size="sm" variant="secondary" data-no-drag @click.stop="emit('reopen')">
        Open the video
      </Button>
      <Button v-else-if="notice.action === 'openPage'" size="sm" variant="secondary" data-no-drag @click.stop="emit('openPage')">
        Watch in tab
        <SquareArrowOutUpRight />
      </Button>
    </div>

    <!-- Drawn over the picture and inside it, so that a picture filling the window shows it too. -->
    <div
      v-if="highlighted"
      class="border-primary pointer-events-none absolute inset-0 border-3"
      :class="!square && 'rounded-lg'"
    />
  </div>
</template>
