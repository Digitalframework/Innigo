import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { FurnitureImageApi, FurnitureImageResponse, Page } from './furniture-image.api';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';

describe('FurnitureImageApi search', () => {
  let api: FurnitureImageApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { getToken: () => of('test-access-token') } },
      ],
    });
    api = TestBed.inject(FurnitureImageApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('uses the case-sensitive backend path, bearer authentication and backend defaults', () => {
    api.search().subscribe();
    const request = http.expectOne('http://localhost:8081/api/images');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.keys()).toEqual([]);
    expect(request.request.headers.get('Authorization')).toBe('Bearer test-access-token');
    expect(request.request.withCredentials).toBe(false);
    request.flush({ content: [] });
  });

  it('sends filters, zero-based paging and repeated sort parameters in priority order', () => {
    api
      .search({
        categoryId: 2,
        room: 'LIVING_ROOM',
        style: 'Modern & warm',
        page: 0,
        size: 20,
        sort: [
          { field: 'category.name', direction: 'asc' },
          { field: 'id', direction: 'desc' },
        ],
      })
      .subscribe();
    const request = http.expectOne((req) => req.url.endsWith('/api/images'));
    const params = request.request.params;
    expect(params.get('categoryId')).toBe('2');
    expect(params.get('room')).toBe('LIVING_ROOM');
    expect(params.get('style')).toBe('Modern & warm');
    expect(params.get('page')).toBe('0');
    expect(params.get('size')).toBe('20');
    expect(params.getAll('sort')).toEqual(['category.name,asc', 'id,desc']);
    request.flush({ content: [] });
  });

  it('preserves the existing single-sort API', () => {
    api.search({ sortBy: 'createdAt' }).subscribe();
    const request = http.expectOne((req) => req.params.get('sort') === 'createdAt,desc');
    request.flush({ content: [] });
  });

  it('returns image metadata and the complete Spring pagination response unchanged', () => {
    const sort = { empty: false, sorted: true, unsorted: false };
    const response: Page<FurnitureImageResponse> = {
      content: [
        {
          id: 7,
          categoryId: 2,
          categorySlug: 'living-room-sofa',
          room: 'LIVING_ROOM',
          categoryName: 'Sofa',
          name: 'Natur Sofa',
          fileName: 'natur.png',
          contentType: 'image/png',
          sizeBytes: 1000,
          widthPx: 1024,
          heightPx: 1024,
          sha256: 'example-hash',
          widthCm: null,
          heightCm: null,
          depthCm: null,
          style: 'Modern',
          createdAt: '2026-09-24T10:43:38.227Z',
          updatedAt: '2026-09-24T10:43:38.227Z',
          contentUrl: '/api/images/7/content',
        },
      ],
      totalPages: 1,
      totalElements: 1,
      size: 20,
      number: 0,
      numberOfElements: 1,
      first: true,
      last: true,
      empty: false,
      sort,
      pageable: { offset: 0, paged: true, sort, pageNumber: 0, pageSize: 20, unpaged: false },
    };
    let received: Page<FurnitureImageResponse> | undefined;
    api.search().subscribe((page) => (received = page));
    http.expectOne('http://localhost:8081/api/images').flush(response);
    expect(received).toEqual(response);
  });

  it('propagates backend failures instead of reporting an empty successful page', () => {
    let failure: HttpErrorResponse | undefined;
    api.search().subscribe({ error: (error) => (failure = error) });
    http
      .expectOne('http://localhost:8081/api/images')
      .flush({}, { status: 500, statusText: 'Server Error' });
    expect(failure?.status).toBe(500);
  });

  it('does not accidentally fetch every category when a category has no backend mapping', () => {
    let received: Page<FurnitureImageResponse> | undefined;
    api.searchByCategory('Sidetable', { size: 20 }).subscribe((page) => (received = page));
    http.expectNone((req) => req.url.endsWith('/api/images'));
    expect(received?.empty).toBe(true);
    expect(received?.pageable.pageSize).toBe(20);
    expect(received?.sort.unsorted).toBe(true);
  });
});
