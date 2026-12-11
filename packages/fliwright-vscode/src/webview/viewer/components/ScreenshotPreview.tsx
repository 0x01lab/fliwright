import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../components/ui/button.js';

interface ScreenshotPreviewProps {
  src: string;
  title: string;
  onClose(): void;
}

export function ScreenshotPreview({ src, title, onClose }: ScreenshotPreviewProps): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [actualSize, setActualSize] = useState(false);

  useLayoutEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  return (
    <dialog ref={dialogRef} aria-label={title} onClose={onClose}
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      className="fixed inset-0 m-auto h-[calc(100dvh-2rem)] max-h-none w-[calc(100dvw-2rem)] max-w-none flex-col overflow-hidden rounded-md border border-border bg-background text-foreground backdrop:bg-black/65 open:flex">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2">
        <h2 className="mr-auto min-w-0 break-words text-[13px] font-semibold">{title}</h2>
        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" size="sm" variant={actualSize ? 'ghost' : 'secondary'}
            aria-pressed={!actualSize} onClick={() => setActualSize(false)}>Fit</Button>
          <Button type="button" size="sm" variant={actualSize ? 'secondary' : 'ghost'}
            aria-label="Actual size (100%)" aria-pressed={actualSize} onClick={() => setActualSize(true)}>100%</Button>
          <Button type="button" size="icon" variant="ghost" aria-label="Close screenshot preview"
            onClick={() => dialogRef.current?.close()}><X aria-hidden="true" /></Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className={actualSize ? 'grid min-h-full w-max min-w-full place-items-center' : 'h-full'}>
          <img src={src} alt={title} draggable={false}
            className={actualSize ? 'block max-w-none' : 'block h-full w-full object-contain'} />
        </div>
      </div>
    </dialog>
  );
}
