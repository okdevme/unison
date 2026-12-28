import type { ParticipantView } from '@/core/protocol'
/**
 * Stand-in for `src/player/pictures/mirror.ts` in the store images: every video shows a still at once (see `mocks/picture.ts`),
 * the main video the reaction, synced videos the movie.
 */
import type { Mirror } from '@/player/pictures/mirror'
import { shallowReactive, watch } from 'vue'
import movieFrame from '../assets/movie.jpg'
import reactionFrame from '../assets/reaction-player.jpg'

export type { Mirror }

/** A stream standing for a still: `mocks/picture.ts` shows its image. */
export interface StillStream { still: string }

export function useMirrors(participants: () => readonly ParticipantView[]): ReadonlyMap<string, Mirror> {
  const mirrors = shallowReactive(new Map<string, Mirror>())
  watch(participants, (list) => {
    for (const p of list) {
      if (mirrors.has(p.id))
        continue
      mirrors.set(p.id, shallowReactive<Mirror>({
        stream: {
          still: p.role === 'anchor'
            ? reactionFrame
            : movieFrame,
        } satisfies StillStream as unknown as MediaStream,
        issue: null,
        frozen: false,
        subtitles: null,
        width: 1920,
        height: 1080,
        show: () => {},
      }))
    }
  }, { immediate: true })
  return mirrors
}
