declare global {
  interface Window {
    gatheringHallDesktop?: {
      print: () => Promise<boolean>;
    };
  }
}

export async function printDocument(): Promise<void> {
  if (window.gatheringHallDesktop) {
    await window.gatheringHallDesktop.print();
    return;
  }

  window.print();
}
