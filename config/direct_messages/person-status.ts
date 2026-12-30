/** Where someone stands while they have the chat open: someone offline is told of by saying nothing. */
export type Activity = 'online' | 'away'

/** The words of a person's activity, as Protobase's presence dot names it. */
export const activityLabels: Record<Activity, string> = { online: 'Online', away: 'Away' }

/** The status a person set, as Protobase's status picker keeps it; `clearsAt` is when it ends, null for never. */
type PersonStatus = { availability: 'automatic' | 'busy' | 'do_not_disturb'; text: string | null; clearsAt: string | null }

/** The words of a set availability, as Protobase's status picker names them; automatic says nothing. */
const availabilityLabels: Record<PersonStatus['availability'], string | undefined> = { automatic: undefined, busy: 'Busy', do_not_disturb: 'Do not disturb' }

/** The status while it holds at `now`; nothing once it cleared. */
const heldStatus = (status: PersonStatus | null | undefined, now: number) => {
  if (!status) return
  if (status.clearsAt !== null && Date.parse(status.clearsAt) <= now) return
  return status
}

/** A person's activity and the status they set that holds at `now`, in words, such as "Online, Busy, Having lunch"; nothing for neither. */
export const personLabel = (activity: Activity | undefined, status: PersonStatus | null | undefined, now: number) => {
  const held = heldStatus(status, now)
  const parts = [activity && activityLabels[activity], held && availabilityLabels[held.availability], held?.text ?? undefined].filter(Boolean)
  return parts.length === 0 ? undefined : parts.join(', ')
}

type Person = { name: string; activity: Activity | undefined; status: PersonStatus | undefined }

/**
 * A group direct message's people in words, for the sidebar's tooltip: each person's name with their activity and
 * status, such as "Sam Okafor: Online; Lena Novak: Away, On vacation". Nothing when nobody has either.
 */
export const groupLabel = (others: readonly Person[], now: number) => {
  const told = others.flatMap((person) => {
    const label = personLabel(person.activity, person.status, now)
    return label === undefined ? [] : [`${person.name}: ${label}`]
  })
  return told.length === 0 ? undefined : told.join('; ')
}
