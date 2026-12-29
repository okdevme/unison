import type { UiClient } from './clients'
import type { ParticipantRecord } from '@/core/types'
import { sendToFrame } from './tabs'

/** The video outlined in its page, and the participant hovered in some UI, highlighted in every UI. */
export class Highlights {
  private outlined: { tabId: number, frameId: number } | null = null
  private hovered: { participantId: string, client: UiClient } | null = null

  get participantId(): string | null {
    return this.hovered?.participantId ?? null
  }

  clear(): void {
    if (!this.outlined)
      return
    sendToFrame(this.outlined.tabId, this.outlined.frameId, { type: 'highlight', candidateId: null })
    this.outlined = null
  }

  /** Outlines a video in its page, instead of any other. */
  outline(tabId: number, frameId: number, candidateId: string | null): void {
    this.clear()
    if (!candidateId)
      return
    this.outlined = { tabId, frameId }
    sendToFrame(tabId, frameId, { type: 'highlight', candidateId })
  }

  /** `client` hovers a participant, or none any more; outlined in its page while it is `connected`. */
  hover(client: UiClient, p: ParticipantRecord | undefined, connected: boolean): void {
    this.clear()
    this.hovered = p
      ? { participantId: p.id, client }
      : null
    if (p?.tabId != null && p.candidateId && connected)
      this.outline(p.tabId, p.frameId, p.candidateId)
  }

  tabRemoved(tabId: number): void {
    if (this.outlined?.tabId === tabId)
      this.outlined = null
  }

  tabActivated(tabId: number): void {
    if (this.outlined && this.outlined.tabId !== tabId)
      this.clear()
  }

  /** A UI closed, maybe while one of its cards was hovered: returns whether that changes what is highlighted. */
  clientClosed(client: UiClient): boolean {
    this.clear()
    if (this.hovered?.client !== client)
      return false
    this.hovered = null
    return true
  }

  /** A removed card gets no mouseleave. */
  participantRemoved(id: string): void {
    if (this.hovered?.participantId !== id)
      return
    this.hovered = null
    this.clear()
  }
}
