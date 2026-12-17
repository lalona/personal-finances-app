import { useRegisterSW } from 'virtual:pwa-register/react';
import { Button } from '@/components/ui/button';

/**
 * Shows "New version available" instead of reloading under the user mid-entry. It sits above the bottom
 * navigation and bottom bars (z-10), which used to cover it on v2 screens.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-24 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-foreground p-3 pl-4 text-sm text-background shadow-lg"
    >
      New version available.
      <span className="flex gap-2">
        <Button
          size="sm"
          variant="ghost"
          className="text-background hover:bg-white/10"
          onClick={() => setNeedRefresh(false)}
        >
          Later
        </Button>
        <Button size="sm" onClick={() => updateServiceWorker(true)}>
          Reload
        </Button>
      </span>
    </div>
  );
}
