import { defineUi } from '@protobase/ui'
import { useDirectMessageMarks } from './components/use-direct-message-marks'

// The direct messages' sidebar marks, which name each one's other people beside the typing and unread counts Protobase
// draws from the realtime relay, as does who is online, away or offline.
export default defineUi({
  marks: { directMessages: useDirectMessageMarks },
})
