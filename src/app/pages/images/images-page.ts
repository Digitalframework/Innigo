import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzMessageService } from 'ng-zorro-antd/message';
import { catchError, finalize, from, map, mergeMap, of, switchMap, tap } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { DesignerStore } from '../../core/designer-store';

interface Picture {
  id: string;
  createdAt: string;
  url?: string;
  failed?: boolean;
  blob?: Blob;
}

@Component({
  selector: 'app-images-page',
  imports: [DatePipe, RouterLink, NzIconModule],
  templateUrl: './images-page.html',
  styleUrl: './images-page.scss',
})
export class ImagesPage {
  private readonly http = inject(HttpClient);
  private readonly endpoint = inject(API_BASE_URL) + '/generated-images';
  private readonly destroy = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly message = inject(NzMessageService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('preview');
  protected readonly store = inject(DesignerStore);
  protected readonly pictures = signal<Picture[]>([]);
  protected readonly selected = signal<Picture | null>(null);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal(false);
  protected readonly page = signal(0);
  protected readonly hasFailed = (picture: Picture) => !!picture.failed;
  protected readonly hasMore = signal(false);

  constructor() {
    this.destroy.onDestroy(() => this.release());
    this.load(0);
  }

  private release(): void {
    for (const picture of this.pictures()) {
      if (picture.url) URL.revokeObjectURL(picture.url);
    }
  }

  protected load(page: number): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set(false);
    this.http.get<Picture[]>(this.endpoint, { params: { page } }).pipe(
      tap(rows => {
        this.release();
        this.page.set(page);
        this.pictures.set(rows);
        this.hasMore.set(rows.length === 12);
      }),
      switchMap(rows => from(rows)),
      mergeMap(row => this.http.get(this.endpoint + '/' + row.id + '/content', { responseType: 'blob' }).pipe(
        map(blob => ({ ...row, blob, url: URL.createObjectURL(blob) })),
        catchError(() => of({ ...row, failed: true })),
      ), 3),
      takeUntilDestroyed(this.destroy),
      finalize(() => this.loading.set(false)),
    ).subscribe({
      next: item => this.pictures.update(rows => rows.map(row => row.id === item.id ? item : row)),
      error: () => this.error.set(true),
    });
  }

  protected choose(picture: Picture): void {
    this.selected.set(picture);
    this.dialog().nativeElement.showModal();
  }

  protected remove(picture: Picture): void {
    if (!confirm('Dieses Bild aus deinen gespeicherten Bildern löschen?')) return;
    this.busy.set(true);
    this.http.delete(this.endpoint + '/' + picture.id).pipe(
      takeUntilDestroyed(this.destroy),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => {
        this.dialog().nativeElement.close();
        if (picture.url) URL.revokeObjectURL(picture.url);
        this.pictures.update(rows => rows.filter(row => row.id !== picture.id));
        this.load(this.pictures().length ? this.page() : Math.max(0, this.page() - 1));
      },
      error: () => this.message.error('Das Bild konnte nicht gelöscht werden.'),
    });
  }

  protected openDesigner(picture: Picture): void {
    if (!picture.blob || this.store.isGenerating() || this.store.isValidating()) return;
    if (this.store.photos().length && !confirm('Das aktuelle Designer-Projekt durch dieses Bild ersetzen?')) return;
    const reader = new FileReader();
    this.busy.set(true);
    reader.onerror = () => {
      this.busy.set(false);
      this.message.error('Das Bild konnte nicht geöffnet werden.');
    };
    reader.onload = () => {
      if (this.destroy.destroyed) return;
      this.busy.set(false);
      for (const result of this.store.results()) {
        if (result.imageUrl.startsWith('blob:')) URL.revokeObjectURL(result.imageUrl);
      }
      this.store.resetProject();
      this.store.addPhoto(String(reader.result));
      void this.router.navigateByUrl('/designer');
    };
    reader.readAsDataURL(picture.blob);
  }
}
