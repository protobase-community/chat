import { view } from '@protobase/schema'
import type { chatPeople } from './data'

export const chatPeopleView = view<typeof chatPeople>('chat_people')
  .names({ singular: 'Person', plural: 'People' })
  .help('Names of people in this organization, matched to message authors and mentions by user ID.')
  .title((r) => r.name)
  .fields((r) => ({ user_id: r.user_id.label('User ID'), name: r.name.label('Name') }))
  .list((r) => ({ columns: [r.user_id, r.name] }))
  .nav({ hidden: true })
