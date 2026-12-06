import { useSignalEffect } from '@preact/signals';
import { SupportDialog } from '../SupportDialog';
import { watchAgentWork, watchNotes, watchSupportPaid } from '../support-ui';

/** Authoring-only chrome. A guest is somebody else's visitor and gets none of it. */
export function AuthoringChrome() {
  // Self-hosted: no "Support MarkLayer" row in the settings menu, so `onSupport`
  // stays null. The card itself never opens (see maybeOfferSupport).
  useSignalEffect(() => {
    // The thank-you is watched for on the same lifecycle, and for the same
    // reason: only somebody who could be asked can have paid, so a read-only
    // guest neither sees the card nor hears back about one.
    const stopWatchingPaid = watchSupportPaid();
    const stopWatchingAgents = watchAgentWork();
    const stopWatchingNotes = watchNotes();
    return () => {
      stopWatchingPaid();
      stopWatchingAgents();
      stopWatchingNotes();
    };
  });

  return <SupportDialog />;
}
