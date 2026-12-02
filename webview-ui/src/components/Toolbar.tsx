import { useState, useRef, useEffect, useCallback } from 'react';
import type { Artifact } from '../types';
import { Icon, type IconName } from './Icon';

interface ToolbarProps {
  onAddArtifact: (type: Artifact['type']) => void;
  selectedArtifact?: Artifact | null;
  onBreakDown?: (artifact: Artifact) => void;
  onEnhance?: (artifact: Artifact) => void;
  onElicit?: (artifact: Artifact) => void;
  themeOverride?: 'light' | 'dark' | null;
  onToggleTheme?: () => void;
  onSwitchProject?: () => void;
  activeFolderName?: string;
  onExport?: () => void;
  onImport?: () => void;
  onHelp?: () => void;
  onStartTour?: () => void;
  onAsk?: () => void;
  schemaIssueCount?: number;
  onFixSchemas?: () => void;
  onValidateSchemas?: () => void;
  schemaValidating?: boolean;
  schemaFixing?: boolean;
  onSprintView?: () => void;
  /** Show Traceability: every requirement with its stories, tests and results. */
  onTraceability?: () => void;
  onJira?: () => void;
  onGraphify?: () => void;
  graphifyReady?: boolean;
  onCatalogue?: () => void;
  onGeneratePlan?: () => void;
  onToggleIdeas?: () => void;
  ideasOpen?: boolean;
  ideasCount?: number;
  /**
   * Which parts to render (all by default). The app header renders the menu
   * (⋯, theme); the Plan action bar renders the plan actions. The project
   * chip moved to the header, so it is off in both.
   */
  sections?: ToolbarSections;
}

export interface ToolbarSections {
  /** Add, selection AI actions, Ask, Notes. */
  plan?: boolean;
  /** Project folder button. */
  project?: boolean;
  /** ⋯ overflow menu and theme toggle. */
  menu?: boolean;
}

/** All artifact types that can be created via the Add menu. */
const ALL_ADD_ITEMS: { type: Artifact['type']; label: string; icon: IconName }[] = [
  { type: 'product-brief',          label: 'Brief',             icon: 'product-brief' },
  { type: 'vision',                 label: 'Vision',            icon: 'vision' },
  { type: 'prd',                    label: 'PRD',               icon: 'prd' },
  { type: 'requirement',            label: 'Requirement',       icon: 'requirement' },
  { type: 'nfr',                    label: 'NFR',               icon: 'nfr' },
  { type: 'additional-req',         label: 'Additional Req',    icon: 'additional-req' },
  { type: 'architecture',           label: 'Architecture',      icon: 'architecture' },
  { type: 'architecture-decision',  label: 'ADR',               icon: 'architecture-decision' },
  { type: 'system-component',       label: 'Component',         icon: 'system-component' },
  { type: 'epic',                   label: 'Epic',              icon: 'epic' },
  { type: 'story',                  label: 'Story',             icon: 'story' },
  { type: 'use-case',               label: 'Use Case',          icon: 'use-case' },
  { type: 'test-strategy',          label: 'Test Strategy',     icon: 'test-strategy' },
  { type: 'test-case',              label: 'Test Case',         icon: 'test-case' },
  { type: 'task',                   label: 'Task',              icon: 'task' },
];

/**
 * Schema-derived parent→allowed-child-type mapping.
 * Source: BMAD schemas:
 *   architecture.schema.json  → decisions[] (ADR), systemComponents[]
 *   prd.schema.json           → requirements.functional[], .nonFunctional[], .technical[]
 *   epics.schema.json         → stories[], useCases[], testStrategy
 *   story.schema.json         → testCases[], tasks[]
 *   requirement.schema.json   → relatedEpics[], architectureDecisions[]
 *
 * Types not listed → fallback to ROOT_TYPES.
 */
const ALLOWED_CHILDREN: Partial<Record<Artifact['type'], Artifact['type'][]>> = {
  'architecture': ['architecture-decision', 'system-component'],
  'prd':          ['requirement', 'nfr', 'additional-req'],
  'epic':         ['story', 'use-case', 'test-strategy', 'test-case'],
  'story':        ['test-case', 'task'],
  'requirement':  ['architecture-decision', 'epic'],
};

/** Root-level types shown when nothing is selected or a type with no children is selected. */
const ROOT_TYPES: Set<Artifact['type']> = new Set([
  'epic', 'requirement', 'prd', 'architecture', 'vision', 'product-brief',
]);

export function Toolbar({ onAddArtifact, selectedArtifact, onBreakDown, onEnhance, onElicit, themeOverride, onToggleTheme, onSwitchProject, activeFolderName, onExport, onImport, onHelp, onStartTour, onAsk, schemaIssueCount, onFixSchemas, onValidateSchemas, schemaValidating, schemaFixing, onSprintView, onTraceability, onJira, onGraphify, graphifyReady, onCatalogue, onGeneratePlan, onToggleIdeas, ideasOpen, ideasCount, sections }: ToolbarProps) {
  const showPlan = sections?.plan ?? true;
  const showProject = sections?.project ?? true;
  const showMenu = sections?.menu ?? true;
  const [open, setOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const canBreakDown = selectedArtifact && (selectedArtifact.type === 'epic' || selectedArtifact.type === 'requirement');
  const canEnhance   = !!selectedArtifact;

  const handleAdd = useCallback((type: Artifact['type']) => {
    onAddArtifact(type);
    setOpen(false);
  }, [onAddArtifact]);

  // Close popover when clicking outside
  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  // Close overflow popover when clicking outside (mirrors the Add popover)
  useEffect(() => {
    if (!overflowOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOverflowOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [overflowOpen]);

  return (
    <div className="toolbar-fab-container" ref={containerRef}>
      {/* Primary add button */}
      {showPlan && (<button
        className={`toolbar-fab-btn${open ? ' open' : ''}`}
        onClick={() => { setOpen(o => !o); setOverflowOpen(false); }}
        title="Add artifact"
        aria-label="Add artifact"
        aria-expanded={open}
      >
        <span className="toolbar-fab-icon">{open ? <Icon name="close" size={16} /> : <Icon name="plus" size={16} />}</span>
        <span className="toolbar-fab-label">Add</span>
      </button>)}

      {/* Context AI actions — only when an artifact is selected */}
      {showPlan && canEnhance && (
        <button
          className="toolbar-ai-btn"
          onClick={() => onEnhance?.(selectedArtifact!)}
          title="Ask AI to enhance selected item"
        >
          <Icon name="sparkle" size={16} />
          <span className="toolbar-btn-label">Enhance</span>
        </button>
      )}
      {showPlan && canBreakDown && (
        <button
          className="toolbar-ai-btn"
          onClick={() => onBreakDown?.(selectedArtifact!)}
          title={`Break down ${selectedArtifact!.type} into stories`}
        >
          <Icon name="split" size={16} />
          <span className="toolbar-btn-label">Break down</span>
        </button>
      )}
      {showPlan && canEnhance && (
        <button
          className="toolbar-ai-btn"
          onClick={() => onElicit?.(selectedArtifact!)}
          title="Elicit with advanced method"
        >
          <Icon name="crystal-ball" size={16} />
          <span className="toolbar-btn-label">Elicit</span>
        </button>
      )}

      {/* Switch / browse project folder button */}
      {showProject && onSwitchProject && (
        <button
          className="toolbar-switch-btn"
          onClick={onSwitchProject}
          title={activeFolderName ? `Active folder: ${activeFolderName} — click to switch` : 'Switch or browse project folder'}
        >
          <Icon name="folder" size={16} />
          {activeFolderName && (
            <span className="toolbar-folder-label">{activeFolderName}</span>
          )}
        </button>
      )}

      {/* Ask / Chat button — always visible as a starting point for the user */}
      {showPlan && onAsk && (
        <button
          className="toolbar-ask-btn"
          onClick={onAsk}
          title="Ask Agile Agent Canvas a question"
        >
          <Icon name="chat" size={16} />
          <span className="toolbar-btn-label">Ask</span>
        </button>
      )}

      {/* Notes button — toggle the Notes drawer. Always visible; primary capture gesture. */}
      {showPlan && onToggleIdeas && (
        <button
          className={`toolbar-ideas-btn${ideasOpen ? ' open' : ''}`}
          onClick={onToggleIdeas}
          title="Toggle notes drawer (Ctrl+Alt+I)"
          aria-label="Toggle notes drawer"
          aria-expanded={!!ideasOpen}
        >
          <Icon name="note" size={16} />
          <span className="toolbar-btn-label">Notes</span>
          {typeof ideasCount === 'number' && ideasCount > 0 && (
            <span className="toolbar-ideas-badge">{ideasCount}</span>
          )}
        </button>
      )}

      {/* Overflow kebab — absorbs Export / Import / Schema / Sprint / Jira / Graphify / Catalogue / Help */}
      {showMenu && (<div className="toolbar-overflow-wrapper">
        <button
          className={`toolbar-overflow-btn${overflowOpen ? ' open' : ''}`}
          onClick={() => { setOverflowOpen(o => !o); setOpen(false); }}
          title="More actions"
          aria-label="More actions"
          aria-expanded={overflowOpen}
        >
          <Icon name="more-horizontal" size={16} />
          {(schemaIssueCount ?? 0) > 0 && (
            <span className="toolbar-overflow-badge">{schemaIssueCount}</span>
          )}
        </button>
        {overflowOpen && (
          <div className="toolbar-popover toolbar-popover--right" role="menu">
            {onExport && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onExport(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="upload" size={16} /></span>
                <span className="toolbar-popover-label">Export</span>
              </button>
            )}
            {onImport && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onImport(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="download" size={16} /></span>
                <span className="toolbar-popover-label">Import</span>
              </button>
            )}
            {(onValidateSchemas || onFixSchemas) && (
              <button
                className="toolbar-popover-item"
                onClick={() => { (schemaIssueCount ?? 0) > 0 ? onFixSchemas?.() : onValidateSchemas?.(); setOverflowOpen(false); }}
                disabled={schemaValidating || schemaFixing}
                title={
                  schemaFixing ? 'Fixing schemas...' :
                  schemaValidating ? 'Validating schemas...' :
                  (schemaIssueCount ?? 0) > 0 ? `Fix ${schemaIssueCount} schema issue(s)` :
                  'Validate artifacts against schemas'
                }
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="wrench" size={16} /></span>
                <span className="toolbar-popover-label">
                  {(schemaIssueCount ?? 0) > 0 ? `Fix schemas (${schemaIssueCount})` : 'Validate schemas'}
                </span>
              </button>
            )}
            {onSprintView && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onSprintView(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="sprint" size={16} /></span>
                <span className="toolbar-popover-label">Sprint Plan</span>
              </button>
            )}
            {onTraceability && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onTraceability(); setOverflowOpen(false); }}
                role="menuitem"
                title="Every requirement with its stories, test cases and results"
              >
                <span className="toolbar-popover-icon"><Icon name="shield" size={16} /></span>
                <span className="toolbar-popover-label">Traceability</span>
              </button>
            )}
            {onJira && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onJira(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="jira" size={16} /></span>
                <span className="toolbar-popover-label">Jira</span>
              </button>
            )}
            {onGraphify && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onGraphify(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon">⬡</span>
                <span className="toolbar-popover-label">{graphifyReady ? 'graphify (active)' : 'graphify'}</span>
              </button>
            )}
            {onCatalogue && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onCatalogue(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="catalogue" size={16} /></span>
                <span className="toolbar-popover-label">Catalogue</span>
              </button>
            )}
            {onHelp && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onHelp(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="help" size={16} /></span>
                <span className="toolbar-popover-label">Help</span>
              </button>
            )}
            {onStartTour && (
              <button
                className="toolbar-popover-item"
                onClick={() => { onStartTour(); setOverflowOpen(false); }}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name="sparkle" size={16} /></span>
                <span className="toolbar-popover-label">Take the Tour</span>
              </button>
            )}
          </div>
        )}
      </div>)}

      {/* Theme toggle */}
      {showMenu && onToggleTheme && (
        <button
          className="toolbar-theme-btn"
          onClick={onToggleTheme}
          title={
            themeOverride === 'light' ? 'Switch to dark theme' :
            themeOverride === 'dark'  ? 'Reset to VS Code theme' :
            'Switch to light theme'
          }
        >
          {themeOverride === 'light' ? <Icon name="moon" size={16} /> : themeOverride === 'dark' ? <Icon name="settings" size={16} /> : <Icon name="sun" size={16} />}
        </button>
      )}

      {/* Add artifact popover */}
      {showPlan && open && (() => {
        // When nothing is selected or selected type has no children → show ROOT_TYPES.
        // When an artifact is selected with defined children → show only its children.
        const children = selectedArtifact ? ALLOWED_CHILDREN[selectedArtifact.type] : undefined;
        const visibleItems = children
          ? ALL_ADD_ITEMS.filter(item => children.includes(item.type))
          : ALL_ADD_ITEMS.filter(item => ROOT_TYPES.has(item.type));
        return (
          <div className="toolbar-popover" role="menu">
            {visibleItems.map(item => (
              <button
                key={item.type}
                className={`toolbar-popover-item ${item.type}`}
                onClick={() => handleAdd(item.type)}
                title={`Add ${item.label}`}
                role="menuitem"
              >
                <span className="toolbar-popover-icon"><Icon name={item.icon} size={16} /></span>
                <span className="toolbar-popover-label">{item.label}</span>
              </button>
            ))}
            {onGeneratePlan && (
              <>
                <div className="toolbar-popover-divider" />
                <button
                  className="toolbar-popover-item toolbar-popover-plan-btn"
                  onClick={() => { onGeneratePlan(); setOpen(false); }}
                  title="Generate Visual Plan"
                  role="menuitem"
                >
                  <span className="toolbar-popover-icon"><Icon name="prd" size={16} /></span>
                  <span className="toolbar-popover-label">Plan</span>
                </button>
              </>
            )}
          </div>
        );
      })()}
    </div>
  );
}
