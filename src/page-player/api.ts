/**
 * The page player: the Unison Player mounted in the page of a video, for videos whose picture can't be mirrored
 * (protected ones, other origins, browsers that can't capture). The page keeps playing the video, and the player shows
 * the element itself in its slot. Its script (`src/entrypoints/page-player.content.ts`) is injected on demand into the video's
 * frame, in the content scripts' world, where it registers itself under `PAGE_PLAYER_KEY` for the agent to call.
 */
export interface PagePlayer {
  /** Open the player around `video`, the video of `participantId`; nothing if it is already open. */
  open: (participantId: string, video: HTMLVideoElement) => void
  /** Close the player, if open for this participant (any if omitted): the video goes back into its page. */
  close: (participantId?: string) => void
}

const PAGE_PLAYER_KEY = '__unisonPagePlayer'

export function pagePlayer(): PagePlayer | undefined {
  return (globalThis as Record<string, unknown>)[PAGE_PLAYER_KEY] as PagePlayer | undefined
}

export function registerPagePlayer(player: PagePlayer): void {
  ;(globalThis as Record<string, unknown>)[PAGE_PLAYER_KEY] = player
}
