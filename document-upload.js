export const DOCUMENT_BUCKET = 'pla-documents';
const chunkSize = 6 * 1024 * 1024;

export function createDocumentUploader(client, projectUrl, signal) {
  const bucketName = DOCUMENT_BUCKET;
  const bucket = client.storage.from(bucketName);
  const project = new URL(projectUrl);
  const uploadOrigin = 'https://' + project.hostname.replace('.supabase.co', '.storage.supabase.co');
  const uploadEndpoint = uploadOrigin + '/storage/v1/upload/resumable';

  async function startResumable(file, storageName, report) {
    signal.throwIfAborted();
    const { Upload } = globalThis.tus;
    await new Promise((resolve, reject) => {
      const done = callback => value => {
        signal.removeEventListener('abort', cancel);
        callback(value);
      };
      const upload = new Upload(file.blob, {
        endpoint: uploadEndpoint,
        chunkSize,
        retryDelays: [0, 1500, 4000],
        uploadDataDuringCreation: false,
        removeFingerprintOnSuccess: true,
        fingerprint: async () => [uploadEndpoint, storageName, file.sha256].join('/'),
        metadata: { bucketName, objectName: storageName, contentType: file.blob.type, cacheControl: '0' },
        async onBeforeRequest(request) {
          signal.throwIfAborted();
          if (new URL(request.getURL(), uploadEndpoint).origin !== uploadOrigin) throw new Error('Недопустимый адрес загрузки.');
          const { data, error } = await client.auth.getSession();
          if (error || !data.session) throw new Error('Сеанс истёк. Войдите заново.');
          request.setHeader('Authorization', 'Bearer ' + data.session.access_token);
        },
        onProgress: (sent, total) => report(Math.floor(100 * sent / total)),
        onError: done(reject),
        onSuccess: done(resolve),
      });
      const cancel = () => {
        upload.abort().catch(() => {});
        done(reject)(signal.reason);
      };
      signal.addEventListener('abort', cancel, { once: true });
      upload.findPreviousUploads().then(previous => {
        if (signal.aborted) return;
        if (previous[0]) upload.resumeFromPreviousUpload(previous[0]);
        upload.start();
      }).catch(done(reject));
    });
  }

  return async (file, storageName, report = () => {}) => {
    signal.throwIfAborted();
    if (file.size > chunkSize) return startResumable(file, storageName, report);
    const { error } = await bucket.upload(storageName, file.blob, {
      contentType: file.blob.type, cacheControl: '0', upsert: false,
    });
    if (error) throw error;
  };
}
