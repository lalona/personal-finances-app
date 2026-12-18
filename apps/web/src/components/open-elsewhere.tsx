/**
 * Shown instead of the app when its data is open in another tab or window (the database can only be
 * open in one). Nothing works here meanwhile, so nothing typed is lost and Drive sync can't upload a
 * copy that isn't saved on this device. Try again reloads, which opens the data if the other one is closed.
 */
import { Button } from '@/components/ui/button';

export function OpenElsewhere() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">The app is open somewhere else</h1>
      <p className="text-base text-muted-foreground">
        It's open in another tab or window on this device, and your data can only be open in one at a time. Close the
        other one, then tap Try again.
      </p>
      <Button type="button" className="h-12" onClick={() => window.location.reload()}>
        Try again
      </Button>
    </main>
  );
}
