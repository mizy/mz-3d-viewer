/** Chrome/Edge hand OS-opened files to the PWA through launchQueue. */
export function consumeLaunchQueue(onFiles: (files: File[]) => void, onError: (error: unknown) => void): void {
  const launchQueue = (
    window as unknown as {
      launchQueue?: { setConsumer: (consumer: (params: { files: FileSystemFileHandle[] }) => void) => void };
    }
  ).launchQueue;
  if (launchQueue === undefined) {
    return;
  }
  launchQueue.setConsumer((params) => {
    if (params.files.length > 0) {
      void Promise.all(params.files.map((handle) => handle.getFile())).then(onFiles, onError);
    }
  });
}
