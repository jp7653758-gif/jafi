export interface DirectDownloadTarget {
  code: string;
  index: number;
  name: string;
  url: string;
}

/**
 * Triggers native browser downloads for each individual file sequentially
 * without bundling them into a ZIP archive.
 */
export async function triggerDirectFileDownloads(
  items: DirectDownloadTarget[],
  delayMs = 220
): Promise<number> {
  if (!items.length || typeof document === 'undefined') {
    return 0;
  }

  let triggered = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const link = document.createElement('a');
    link.href = item.url;
    link.download = item.name;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    triggered++;

    if (i < items.length - 1 && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return triggered;
}
