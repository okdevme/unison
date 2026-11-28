/** Colors telling the videos apart on the timeline, by their position in Unison. */
const LANES = [
  'bg-primary',
  'bg-teal-400',
  'bg-amber-400',
  'bg-rose-400',
  'bg-sky-400',
  'bg-lime-400',
  'bg-fuchsia-400',
  'bg-cyan-400',
  'bg-yellow-400',
  'bg-pink-400',
]

export function laneColor(index: number): string {
  return LANES[index % LANES.length]
}
