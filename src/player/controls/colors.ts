/** Colors telling the videos apart on the timeline, by their position in Unison. */
const LANES = [
  'text-violet-400',
  'text-teal-400',
  'text-amber-400',
  'text-rose-400',
  'text-sky-400',
  'text-lime-400',
  'text-fuchsia-400',
  'text-cyan-400',
  'text-yellow-400',
  'text-pink-400',
]

export function laneColor(index: number): string {
  return LANES[index % LANES.length]
}
