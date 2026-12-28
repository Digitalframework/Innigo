import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DEFAULT_API_BASE_URL } from './api-config';
import { GenerationService } from './generation.service';

describe('GenerationService automatic saving', () => {
  let http: HttpTestingController;
  let service: GenerationService;
  const id = '12345678-1234-4321-8123-123456789012';
  const jobId = id.replaceAll('-', '');
  const saveUrl = `${DEFAULT_API_BASE_URL}/generated-images`;
  const request = { roomImages: [], imageIds: [1], prompt: 'Room' };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(GenerationService);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    http.verify();
  });

  async function completeJob(generatedImageId?: string) {
    await vi.waitFor(() => http.expectOne('/generation-api/generate').flush({ jobId }));
    const path = `/generation-api/jobs/${jobId}`;
    await vi.waitFor(() => http.expectOne(path).flush({ jobId, status: 'done', generatedImageId }));
    await vi.waitFor(() => http.expectOne(path + '/image').flush(new Blob(['png'], { type: 'image/png' })));
  }

  it('uses the saved ID without uploading the result twice', async () => {
    const pending = service.generate(request, 1);
    await completeJob(id);
    expect((await pending).results[0].generatedImageId).toBe(id);
    http.expectNone(saveUrl);
  });

  it('saves a legacy result with the original job UUID', async () => {
    const pending = service.generate(request, 1);
    await completeJob();
    const save = http.expectOne({ method: 'POST', url: saveUrl });
    expect(save.request.body.get('jobId')).toBe(id);
    expect(save.request.body.get('file').type).toBe('image/png');
    save.flush({ id });
    expect((await pending).results[0].generatedImageId).toBe(id);
  });

  it('keeps the preview if saving fails without generating again', async () => {
    const pending = service.generate(request, 1);
    await completeJob();
    http.expectOne(saveUrl).flush({}, { status: 503, statusText: 'Unavailable' });
    expect((await pending).results[0]).toMatchObject({ generatedImageId: null, imageUrl: 'blob:preview' });
  });
});
