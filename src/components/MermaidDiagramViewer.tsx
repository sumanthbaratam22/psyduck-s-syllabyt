import React, { useEffect, useMemo, useRef, useState } from 'react';
import mermaid from 'mermaid';
import {
  Download,
  GitBranch,
  Loader2,
  Maximize2,
  Minimize2,
  Network,
  RotateCcw,
  Scan,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DiagramType, FlowchartDiagram, MindMapDiagram } from '../types';
import {
  buildMermaidFlowchartFromDiagram,
  buildMermaidMindMapFromDiagram,
} from '../utils/studyLogic';

let mermaidInitialized = false;

function ensureMermaidInitialized() {
  if (mermaidInitialized) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: '"Plus Jakarta Sans", "Inter", system-ui, sans-serif',
    themeVariables: {
      fontFamily: '"Plus Jakarta Sans", "Inter", system-ui, sans-serif',
      fontSize: '13px',
      primaryColor: '#EEF2FF',
      primaryTextColor: '#0F172A',
      primaryBorderColor: '#4338CA',
      secondaryColor: '#E0F2FE',
      secondaryTextColor: '#0F172A',
      secondaryBorderColor: '#0284C7',
      tertiaryColor: '#FEF3C7',
      tertiaryTextColor: '#0F172A',
      tertiaryBorderColor: '#D97706',
      lineColor: '#64748B',
      textColor: '#0F172A',
      mainBkg: '#EEF2FF',
      nodeBorder: '#4338CA',
      clusterBkg: '#F8FAFC',
      clusterBorder: '#CBD5E1',
      cScale0: '#4338CA',
      cScale1: '#E0E7FF',
      cScale2: '#CCFBF1',
      cScale3: '#FEF3C7',
      cScale4: '#E0F2FE',
      cScale5: '#F1F5F9',
    },
    mindmap: {
      padding: 16,
      useMaxWidth: false,
    },
    flowchart: {
      curve: 'basis',
      nodeSpacing: 36,
      rankSpacing: 44,
      padding: 14,
      useMaxWidth: false,
    },
  });
  mermaidInitialized = true;
}

interface MermaidDiagramViewerProps {
  topicTitle: string;
  diagramType: DiagramType;
  mindMap: MindMapDiagram | null;
  flowchart: FlowchartDiagram | null;
  loading: boolean;
  onChangeType: (type: DiagramType) => void;
  onGenerate: (type: DiagramType) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', text: string) => void;
}

export function MermaidDiagramViewer({
  topicTitle,
  diagramType,
  mindMap,
  flowchart,
  loading,
  onChangeType,
  onGenerate,
  onNotify,
}: MermaidDiagramViewerProps) {
  const [renderedSvg, setRenderedSvg] = useState<string>('');
  const [renderFailed, setRenderFailed] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragStartRef = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  const downloadMenuRef = useRef<HTMLDivElement | null>(null);

  const activeDiagram = diagramType === 'mindmap' ? mindMap : flowchart;

  const mermaidSyntax = useMemo(() => {
    if (diagramType === 'mindmap' && mindMap && mindMap.branches.length > 0) {
      return buildMermaidMindMapFromDiagram(mindMap);
    }
    if (diagramType === 'flowchart' && flowchart && flowchart.nodes.length > 0) {
      return buildMermaidFlowchartFromDiagram(flowchart);
    }
    return '';
  }, [diagramType, mindMap, flowchart]);

  // Render Mermaid vector SVG safely whenever syntax changes
  useEffect(() => {
    if (!mermaidSyntax) {
      setRenderedSvg('');
      setRenderFailed(false);
      return;
    }
    let cancelled = false;
    setRendering(true);
    setRenderFailed(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });

    const renderId = `ss_mermaid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      ensureMermaidInitialized();
      mermaid
        .render(renderId, mermaidSyntax)
        .then(({ svg }) => {
          if (cancelled) return;
          setRenderedSvg(svg);
          setRenderFailed(false);
        })
        .catch(() => {
          if (cancelled) return;
          setRenderedSvg('');
          setRenderFailed(true);
          // Clean up any stray Mermaid error element appended to body
          const stray = document.getElementById(`d${renderId}`);
          stray?.remove();
        })
        .finally(() => {
          if (!cancelled) setRendering(false);
        });
    } catch {
      setRenderedSvg('');
      setRenderFailed(true);
      setRendering(false);
    }

    return () => {
      cancelled = true;
    };
  }, [mermaidSyntax]);

  // Close download dropdown on outside click & Escape key for modal
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreen(false);
        setDownloadOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const fileBaseName = useMemo(() => {
    const slug = (topicTitle || 'diagram')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    return `${slug || 'syllabistream'}-${diagramType}`;
  }, [topicTitle, diagramType]);

  const handleDownloadSvg = () => {
    if (!renderedSvg) return;
    const blob = new Blob([renderedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileBaseName}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setDownloadOpen(false);
    onNotify('success', 'Downloaded high-resolution SVG diagram.');
  };

  const handleDownloadPng = () => {
    if (!renderedSvg) return;
    setDownloadOpen(false);
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(renderedSvg, 'image/svg+xml');
      const svgEl = doc.documentElement;
      const viewBox = svgEl.getAttribute('viewBox')?.split(/\s+/).map(Number);
      const width = Math.max(
        480,
        Math.ceil(viewBox && viewBox.length === 4 ? viewBox[2] : Number(svgEl.getAttribute('width')) || 900)
      );
      const height = Math.max(
        320,
        Math.ceil(viewBox && viewBox.length === 4 ? viewBox[3] : Number(svgEl.getAttribute('height')) || 600)
      );

      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      const svgBlob = new Blob([renderedSvg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) {
            onNotify('error', 'Could not export PNG. Try downloading SVG instead.');
            return;
          }
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `${fileBaseName}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(pngUrl);
          onNotify('success', 'Downloaded crisp PNG diagram.');
        }, 'image/png');
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        onNotify('error', 'PNG export failed in this browser. Try downloading SVG instead.');
      };
      img.src = url;
    } catch {
      onNotify('error', 'Could not export PNG. Try downloading SVG instead.');
    }
  };

  const handleFit = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!fullscreen && zoom <= 1) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY, originX: pan.x, originY: pan.y };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    setPan({
      x: dragStartRef.current.originX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.originY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  const renderCanvasContent = (isModal: boolean) => {
    if (!activeDiagram) {
      return (
        <div className="py-10 px-4 text-center space-y-3 border border-dashed border-[#CBD5E1] rounded-xl bg-[#F8FAFC]">
          <h3 className="font-heading text-sm font-semibold text-[#0F172A]">
            {diagramType === 'mindmap' ? 'Concept Mind Map' : 'Exam Step Flowchart'}
          </h3>
          <p className="text-xs text-[#475569] leading-relaxed">
            {diagramType === 'mindmap'
              ? 'Visualize key branches and subtopics in a crisp, zoomable diagram.'
              : 'Map the step-by-step logic, decisions, and algorithm flow for quick revision.'}
          </p>
          <button
            type="button"
            onClick={() => onGenerate(diagramType)}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {diagramType === 'mindmap' ? 'Generate Mind Map' : 'Generate Flowchart'}
          </button>
        </div>
      );
    }

    if (renderFailed) {
      return diagramType === 'mindmap' && mindMap ? (
        <FallbackMindMapTree diagram={mindMap} />
      ) : flowchart ? (
        <FallbackFlowchartCards diagram={flowchart} />
      ) : null;
    }

    if (rendering || !renderedSvg) {
      return (
        <div className="py-14 flex flex-col items-center justify-center gap-2 text-xs text-[#475569] bg-[#F8FAFC] rounded-xl border border-[#E2E8F0]">
          <Loader2 className="w-5 h-5 animate-spin text-[#4338CA]" />
          <span>Rendering crisp vector diagram...</span>
        </div>
      );
    }

    return (
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className={`relative overflow-auto rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] ${
          isModal ? 'flex-1 min-h-0' : 'min-h-[260px] max-h-[420px]'
        } ${isModal || zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
      >
        <div
          className="min-w-full min-h-full flex items-center justify-center p-4 transition-transform duration-150 ease-out origin-center"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
          dangerouslySetInnerHTML={{ __html: renderedSvg }}
        />
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Diagram Mode Segmented Toggle */}
      <div
        className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg"
        role="group"
        aria-label="Diagram type"
      >
        <button
          type="button"
          onClick={() => onChangeType('mindmap')}
          aria-pressed={diagramType === 'mindmap'}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            diagramType === 'mindmap'
              ? 'bg-white text-[#4338CA] shadow-xs'
              : 'text-[#475569] hover:text-[#0F172A]'
          }`}
        >
          <Network className="w-3.5 h-3.5" />
          Mind Map
        </button>
        <button
          type="button"
          onClick={() => onChangeType('flowchart')}
          aria-pressed={diagramType === 'flowchart'}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            diagramType === 'flowchart'
              ? 'bg-white text-[#4338CA] shadow-xs'
              : 'text-[#475569] hover:text-[#0F172A]'
          }`}
        >
          <GitBranch className="w-3.5 h-3.5" />
          Flowchart
        </button>
      </div>

      {/* Compact Action Toolbar */}
      {activeDiagram && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
              aria-label="Zoom out"
              title="Zoom out"
              className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-white rounded-md transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-medium text-[#475569] w-10 text-center tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
              aria-label="Zoom in"
              title="Zoom in"
              className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-white rounded-md transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFit}
              aria-label="Fit to screen"
              title="Fit to screen"
              className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-white rounded-md transition-colors cursor-pointer"
            >
              <Scan className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setFullscreen(true)}
              aria-label="Open fullscreen diagram"
              title="Fullscreen"
              className="p-1.5 text-[#475569] hover:text-[#4338CA] hover:bg-white rounded-md transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            <div className="relative" ref={downloadMenuRef}>
              <button
                type="button"
                onClick={() => setDownloadOpen((prev) => !prev)}
                disabled={!renderedSvg || renderFailed}
                aria-label="Download diagram"
                title="Download SVG or PNG"
                className="p-1.5 text-[#475569] hover:text-[#4338CA] hover:bg-white rounded-md transition-colors disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
              {downloadOpen && (
                <div className="absolute right-0 mt-1 w-32 bg-white border border-[#E2E8F0] rounded-lg shadow-lg py-1 z-20">
                  <button
                    type="button"
                    onClick={handleDownloadSvg}
                    className="w-full px-3 py-1.5 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    Download SVG
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPng}
                    className="w-full px-3 py-1.5 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    Download PNG
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onGenerate(diagramType)}
              disabled={loading}
              aria-label="Regenerate diagram"
              title="Regenerate"
              className="p-1.5 text-[#475569] hover:text-[#4338CA] hover:bg-white rounded-md transition-colors disabled:opacity-50 cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}

      {/* Main Diagram Stage */}
      {renderCanvasContent(false)}

      {/* Quiet caption when fallback card tree is shown */}
      {activeDiagram && renderFailed && (
        <p className="text-[11px] text-[#64748B] text-center">
          Showing structured hierarchy view for maximum clarity.
        </p>
      )}

      {/* Fullscreen Interactive Modal */}
      {fullscreen && activeDiagram && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-xs p-4 sm:p-6 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label={`${activeDiagram.title} fullscreen diagram`}
        >
          <div className="w-full max-w-6xl h-[90vh] bg-white border border-[#E2E8F0] rounded-2xl shadow-xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-heading text-sm sm:text-base font-bold text-[#0F172A] truncate">
                  {activeDiagram.title}
                </h3>
                <p className="text-[11px] text-[#475569]">
                  {diagramType === 'mindmap' ? 'Concept Mind Map' : 'Exam Step Flowchart'} · Drag canvas to pan
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  aria-label="Zoom out"
                  className="p-2 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-medium text-[#475569] w-12 text-center tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  aria-label="Zoom in"
                  className="p-2 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleFit}
                  className="px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg whitespace-nowrap cursor-pointer"
                >
                  Fit
                </button>
                {renderedSvg && !renderFailed && (
                  <>
                    <button
                      type="button"
                      onClick={handleDownloadSvg}
                      className="px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:text-[#4338CA] hover:bg-indigo-50 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      SVG
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadPng}
                      className="px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:text-[#4338CA] hover:bg-indigo-50 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      PNG
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setFullscreen(false)}
                  aria-label="Close fullscreen diagram"
                  className="p-2 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg cursor-pointer"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 flex-1 min-h-0 flex flex-col bg-[#F8FAFC]">
              {renderCanvasContent(true)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FallbackMindMapTree({ diagram }: { diagram: MindMapDiagram }) {
  return (
    <div className="space-y-3 p-1">
      <div className="px-4 py-2.5 rounded-xl bg-[#4338CA] text-white text-xs font-heading font-semibold text-center">
        {diagram.title}
      </div>
      <div className="relative pl-5 space-y-3">
        <div className="absolute left-2 top-0 bottom-3 w-px bg-[#CBD5E1]" aria-hidden="true" />
        {diagram.branches.map((branch, idx) => (
          <div key={idx} className="relative">
            <div className="absolute -left-3 top-4 w-3 h-px bg-[#CBD5E1]" aria-hidden="true" />
            <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
              <div className="font-heading text-xs font-semibold text-[#0F172A]">{branch.label}</div>
              {branch.subtopics.length > 0 && (
                <ul className="pl-3 space-y-1">
                  {branch.subtopics.map((sub, sIdx) => (
                    <li key={sIdx} className="text-[11px] text-[#475569] flex items-start gap-1.5">
                      <span className="text-[#94A3B8] select-none">—</span>
                      <span>{sub}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FallbackFlowchartCards({ diagram }: { diagram: FlowchartDiagram }) {
  return (
    <div className="space-y-2.5 p-1">
      <div className="text-center font-heading text-xs font-semibold text-[#0F172A] mb-2">
        {diagram.title}
      </div>
      {diagram.nodes.map((node, idx) => {
        const badgeStyle =
          node.type === 'start'
            ? 'bg-emerald-50 border-emerald-200 text-[#0F172A]'
            : node.type === 'decision'
            ? 'bg-[#FEF3C7] border-amber-200 text-[#0F172A]'
            : node.type === 'end'
            ? 'bg-sky-50 border-sky-200 text-[#0F172A]'
            : 'bg-indigo-50/70 border-indigo-200 text-[#0F172A]';
        return (
          <div key={node.id} className="flex flex-col items-center">
            <div className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-medium text-center ${badgeStyle}`}>
              {node.label}
            </div>
            {idx < diagram.nodes.length - 1 && (
              <div className="w-px h-3 bg-[#94A3B8]" aria-hidden="true" />
            )}
          </div>
        );
      })}
    </div>
  );
}
