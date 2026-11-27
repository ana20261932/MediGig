import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Download,
  FileSearch, FileText, FolderOpen, Search, Upload, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Badge, Button, Input, Modal } from './ui';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

interface ExtractedPage {
  pageNumber: number;
  text: string;
}

interface SearchMatch {
  id: string;
  pageNumber: number;
  snippet: string;
  matchIndex: number;
}

export interface PdfViewerProps {
  filePath?: string;
  title?: string;
  allowSourceControls?: boolean;
  onAcknowledge?: () => void | Promise<void>;
  acknowledgedAt?: string;
  ackLoading?: boolean;
  className?: string;
  viewportHeightClass?: string;
}

export function PdfViewer({
  filePath = '/docs/netcare-preshift-pack.pdf',
  title,
  allowSourceControls = false,
  onAcknowledge,
  acknowledgedAt,
  ackLoading,
  className,
  viewportHeightClass = 'h-[480px]',
}: PdfViewerProps) {
  const [sourceUrl, setSourceUrl] = useState(filePath);
  const [pathDraft, setPathDraft] = useState(filePath);
  const [sourceLabel, setSourceLabel] = useState(title || filePath.split('/').pop() || 'Document.pdf');
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1.1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [extractedPages, setExtractedPages] = useState<ExtractedPage[]>([]);
  const [query, setQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [showTextPanel, setShowTextPanel] = useState(false);
  const [copiedPage, setCopiedPage] = useState<number | null>(null);

  const docRef = useRef<any>(null);
  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
  const pageWrapRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    setSourceUrl(filePath);
    setPathDraft(filePath);
    setSourceLabel(title || filePath.split('/').pop() || 'Document.pdf');
  }, [filePath, title]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    };
  }, []);

  const loadDocument = useCallback(async (url: string) => {
    if (!url) return;
    setLoading(true);
    setError('');
    setExtractedPages([]);
    setNumPages(0);
    setCurrentPage(1);
    setActiveMatchIdx(0);
    try {
      const task = pdfjsLib.getDocument({ url });
      const pdf = await task.promise;
      docRef.current = pdf;
      setNumPages(pdf.numPages);

      const pagesText: ExtractedPage[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const strings: string[] = [];
        let lastY: number | null = null;
        for (const item of content.items as any[]) {
          if (typeof item.str !== 'string') continue;
          const y = item.transform?.[5];
          if (lastY !== null && typeof y === 'number' && Math.abs(y - lastY) > 5) {
            strings.push('\n');
          }
          strings.push(item.str);
          if (typeof y === 'number') lastY = y;
        }
        pagesText.push({
          pageNumber: i,
          text: strings.join(' ').replace(/\s+\n/g, '\n').replace(/\n\s+/g, '\n').replace(/[ \t]{2,}/g, ' ').trim(),
        });
      }
      setExtractedPages(pagesText);
    } catch (err: any) {
      setError(err?.message || 'Unable to load or extract text from this PDF document.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocument(sourceUrl);
  }, [sourceUrl, loadDocument]);

  const renderPages = useCallback(async () => {
    const pdf = docRef.current;
    if (!pdf || !numPages) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      const canvas = canvasRefs.current[pageNum];
      if (!canvas) continue;
      try {
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: zoom });
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch {}
    }
  }, [numPages, zoom]);

  useEffect(() => {
    if (!loading && numPages > 0) {
      renderPages();
    }
  }, [loading, numPages, zoom, renderPages]);

  const matches = useMemo<SearchMatch[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const found: SearchMatch[] = [];
    for (const p of extractedPages) {
      const hay = p.text.toLowerCase();
      let idx = 0;
      let count = 0;
      while ((idx = hay.indexOf(q, idx)) !== -1 && count < 40) {
        const start = Math.max(0, idx - 36);
        const end = Math.min(p.text.length, idx + q.length + 48);
        const snippet = `${start > 0 ? '…' : ''}${p.text.slice(start, end)}${end < p.text.length ? '…' : ''}`;
        found.push({
          id: `${p.pageNumber}-${idx}`,
          pageNumber: p.pageNumber,
          snippet,
          matchIndex: idx,
        });
        idx += Math.max(1, q.length);
        count++;
      }
    }
    return found;
  }, [extractedPages, query]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [query]);

  const goToPage = useCallback((pageNum: number) => {
    const clamped = Math.max(1, Math.min(numPages || 1, pageNum));
    setCurrentPage(clamped);
    const el = pageWrapRefs.current[clamped];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [numPages]);

  const jumpMatch = (nextIdx: number) => {
    if (!matches.length) return;
    const wrapped = ((nextIdx % matches.length) + matches.length) % matches.length;
    setActiveMatchIdx(wrapped);
    goToPage(matches[wrapped].pageNumber);
  };

  const handleViewportScroll = () => {
    const vp = viewportRef.current;
    if (!vp || !numPages) return;
    const mid = vp.scrollTop + vp.clientHeight * 0.35;
    for (let i = 1; i <= numPages; i++) {
      const el = pageWrapRefs.current[i];
      if (!el) continue;
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (mid >= top && mid <= bottom) {
        if (currentPage !== i) setCurrentPage(i);
        break;
      }
    }
  };

  const handleLocalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    const objUrl = URL.createObjectURL(file);
    blobUrlRef.current = objUrl;
    setSourceUrl(objUrl);
    setPathDraft(file.name);
    setSourceLabel(file.name);
    e.target.value = '';
  };

  const highlightText = (text: string, q: string) => {
    if (!q.trim()) return text;
    const escaped = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
    return parts.map((part, i) =>
      part.toLowerCase() === q.trim().toLowerCase() ? (
        <mark key={i} className="rounded bg-amber-300/80 px-0.5 font-semibold text-ink-950">{part}</mark>
      ) : (
        <React.Fragment key={i}>{part}</React.Fragment>
      ),
    );
  };

  const copyExtractedPage = (page: ExtractedPage) => {
    navigator.clipboard?.writeText(page.text).catch(() => {});
    setCopiedPage(page.pageNumber);
    setTimeout(() => setCopiedPage(null), 1600);
  };

  const activeMatch = matches[activeMatchIdx];

  return (
    <div className={cn('overflow-hidden rounded-2xl border border-teal-900/12 bg-white shadow-sm', className)}>
      {/* optional source path / upload bar */}
      {allowSourceControls && (
        <div className="flex flex-wrap items-center gap-2 border-b border-teal-900/8 bg-mint-50/70 px-3.5 py-2.5">
          <div className="relative min-w-[200px] flex-1">
            <FolderOpen className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-teal-700" />
            <Input
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pathDraft.trim()) {
                  setSourceUrl(pathDraft.trim());
                  setSourceLabel(pathDraft.trim().split('/').pop() || 'Document.pdf');
                }
              }}
              placeholder="/docs/netcare-preshift-pack.pdf"
              className="h-9 bg-white pl-8 text-[11px]"
            />
          </div>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              if (!pathDraft.trim()) return;
              setSourceUrl(pathDraft.trim());
              setSourceLabel(pathDraft.trim().split('/').pop() || 'Document.pdf');
            }}
          >
            Load path
          </Button>
          <input ref={fileInputRef} type="file" accept="application/pdf" onChange={handleLocalFile} className="hidden" />
          <Button size="xs" variant="brand" onClick={() => fileInputRef.current?.click()} icon={<Upload className="h-3 w-3" />}>
            Open PDF file
          </Button>
        </div>
      )}

      {/* top controls: navigation, zoom, text extraction & search */}
      <div className="flex flex-wrap items-center gap-2 border-b border-teal-900/10 bg-[#f7fbf9] px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-teal-700/10 text-teal-700">
            <FileText className="h-3.5 w-3.5" />
          </span>
          <span className="max-w-[160px] truncate text-[11px] font-bold text-ink-950">{sourceLabel}</span>
        </div>

        {/* page turning */}
        <div className="flex items-center gap-1 rounded-full border border-teal-900/10 bg-white px-1.5 py-0.5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => goToPage(currentPage - 1)}
            className="grid h-6 w-6 place-items-center rounded-full text-ink-700 hover:bg-mint-100 disabled:opacity-35"
            aria-label="Previous page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="px-1.5 text-[10px] font-bold tabular-nums text-ink-900">
            Page {numPages ? currentPage : 0} / {numPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => goToPage(currentPage + 1)}
            className="grid h-6 w-6 place-items-center rounded-full text-ink-700 hover:bg-mint-100 disabled:opacity-35"
            aria-label="Next page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* zoom controls */}
        <div className="flex items-center gap-1 rounded-full border border-teal-900/10 bg-white px-1.5 py-0.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
            className="grid h-6 w-6 place-items-center rounded-full text-ink-700 hover:bg-mint-100"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1.1)}
            className="px-1.5 text-[10px] font-bold tabular-nums text-ink-800"
            title="Reset zoom"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, Math.round((z + 0.15) * 100) / 100))}
            className="grid h-6 w-6 place-items-center rounded-full text-ink-700 hover:bg-mint-100"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* search bar */}
        <div className="relative flex min-w-[180px] flex-1 items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches.length) jumpMatch(activeMatchIdx + (e.shiftKey ? -1 : 1));
            }}
            placeholder="Search PDF content…"
            className="h-8 w-full rounded-full border border-teal-900/12 bg-white pl-8 pr-20 text-[11px] text-ink-950 outline-none focus:border-teal-600"
          />
          {query && (
            <div className="absolute right-1.5 flex items-center gap-0.5">
              <span className="px-1 text-[9px] font-bold tabular-nums text-teal-800">
                {matches.length ? `${activeMatchIdx + 1}/${matches.length}` : '0'}
              </span>
              <button type="button" onClick={() => jumpMatch(activeMatchIdx - 1)} disabled={!matches.length} className="grid h-5 w-5 place-items-center rounded-full hover:bg-mint-100 disabled:opacity-30" aria-label="Previous match">
                <ChevronUp className="h-3 w-3" />
              </button>
              <button type="button" onClick={() => jumpMatch(activeMatchIdx + 1)} disabled={!matches.length} className="grid h-5 w-5 place-items-center rounded-full hover:bg-mint-100 disabled:opacity-30" aria-label="Next match">
                <ChevronDown className="h-3 w-3" />
              </button>
              <button type="button" onClick={() => setQuery('')} className="grid h-5 w-5 place-items-center rounded-full text-slate-400 hover:text-ink-900" aria-label="Clear search">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant={showTextPanel ? 'primary' : 'outline'}
            onClick={() => setShowTextPanel((v) => !v)}
            icon={<FileSearch className="h-3 w-3" />}
          >
            {showTextPanel ? 'Hide text' : 'Extracted text'}
          </Button>
          <a
            href={sourceUrl}
            download={sourceLabel}
            className="grid h-8 w-8 place-items-center rounded-full border border-teal-900/12 bg-white text-ink-700 hover:bg-mint-50"
            title="Download PDF"
            aria-label="Download PDF"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* search results strip */}
      {query.trim() && (
        <div className="border-b border-amber-200/70 bg-amber-50/70 px-3 py-2">
          {matches.length === 0 ? (
            <div className="text-[11px] font-medium text-amber-900">
              No matches for “{query}” in extracted PDF text ({extractedPages.length} pages scanned).
            </div>
          ) : (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                {matches.length} match{matches.length === 1 ? '' : 'es'}:
              </span>
              {matches.slice(0, 10).map((m, idx) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setActiveMatchIdx(idx);
                    goToPage(m.pageNumber);
                  }}
                  className={cn(
                    'shrink-0 rounded-lg border px-2.5 py-1 text-left text-[10px] transition',
                    idx === activeMatchIdx
                      ? 'border-amber-500 bg-white font-semibold text-ink-950 shadow-sm'
                      : 'border-amber-200/80 bg-white/70 text-slate-600 hover:bg-white',
                  )}
                >
                  <span className="mr-1.5 font-bold text-teal-700">p.{m.pageNumber}</span>
                  <span>{highlightText(m.snippet, query)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* viewport + optional extracted text inspector */}
      <div className={cn('grid', showTextPanel ? 'lg:grid-cols-[1.35fr_1fr]' : 'grid-cols-1')}>
        <div
          ref={viewportRef}
          onScroll={handleViewportScroll}
          className={cn('overflow-auto bg-slate-100/90 p-4', viewportHeightClass)}
        >
          {loading ? (
            <div className="grid h-full place-items-center text-[12px] font-medium text-slate-500">
              Rendering PDF & extracting searchable text…
            </div>
          ) : error ? (
            <div className="mx-auto my-8 max-w-md rounded-2xl border border-rose-200 bg-white p-5 text-center">
              <div className="text-[13px] font-bold text-rose-700">Could not display PDF</div>
              <div className="mt-1 text-[11px] text-slate-500">{error}</div>
            </div>
          ) : (
            <div className="mx-auto flex w-fit flex-col items-center gap-4">
              {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => {
                const hasActiveMatch = activeMatch?.pageNumber === pageNum;
                return (
                  <div
                    key={pageNum}
                    ref={(el) => { pageWrapRefs.current[pageNum] = el; }}
                    className={cn(
                      'relative overflow-hidden rounded-xl border bg-white shadow-md transition',
                      hasActiveMatch ? 'border-amber-400 ring-2 ring-amber-300/60' : 'border-teal-900/12',
                    )}
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                      <span>Page {pageNum} of {numPages}</span>
                      {hasActiveMatch && <Badge tone="amber" className="!py-0 text-[9px]">Match on page</Badge>}
                    </div>
                    <canvas ref={(el) => { canvasRefs.current[pageNum] = el; }} className="block bg-white" />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {showTextPanel && (
          <div className={cn('overflow-y-auto border-t border-teal-900/10 bg-[#fafdfb] p-3.5 lg:border-l lg:border-t-0', viewportHeightClass)}>
            <div className="mb-2.5 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-teal-700">Extracted Text</div>
                <div className="text-[10px] text-slate-400">{extractedPages.length} pages indexed for keyword search</div>
              </div>
            </div>
            <div className="space-y-3">
              {extractedPages.map((p) => (
                <div key={p.pageNumber} className="rounded-xl border border-teal-900/10 bg-white p-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <button type="button" onClick={() => goToPage(p.pageNumber)} className="text-[10px] font-bold text-teal-700 hover:underline">
                      Page {p.pageNumber}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyExtractedPage(p)}
                      className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-500 hover:text-ink-900"
                    >
                      <Copy className="h-2.5 w-2.5" /> {copiedPage === p.pageNumber ? 'Copied' : 'Copy text'}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-slate-700">
                    {highlightText(p.text || 'No embedded text found on this page.', query)}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* optional pre-shift orientation read & sign footer */}
      {onAcknowledge && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-teal-900/10 bg-mint-50/70 px-4 py-3">
          {acknowledgedAt ? (
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> Read & signed on {new Date(acknowledgedAt).toLocaleString('en-ZA')}
            </div>
          ) : (
            <div className="text-[11px] text-slate-600">Review the facility details & emergency codes above, then confirm sign-off.</div>
          )}
          {!acknowledgedAt && (
            <Button size="sm" variant="brand" loading={ackLoading} onClick={onAcknowledge} icon={<CheckCircle2 className="h-3.5 w-3.5" />}>
              Mark Read & Sign
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function PdfViewerModal({
  open,
  onClose,
  filePath,
  title,
  onAcknowledge,
  acknowledgedAt,
  ackLoading,
}: {
  open: boolean;
  onClose: () => void;
  filePath?: string;
  title?: string;
  onAcknowledge?: () => void | Promise<void>;
  acknowledgedAt?: string;
  ackLoading?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={title || 'Document Viewer'}
      subtitle="Render PDF, extract text, and search keywords"
    >
      {open && (
        <PdfViewer
          filePath={filePath}
          title={title}
          onAcknowledge={onAcknowledge}
          acknowledgedAt={acknowledgedAt}
          ackLoading={ackLoading}
          viewportHeightClass="h-[58vh]"
        />
      )}
    </Modal>
  );
}
