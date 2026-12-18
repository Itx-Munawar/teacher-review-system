import React from 'react';
import type { Teacher } from '../types';

interface CompareBarProps {
    compareList: Teacher[];
    compareLoading: boolean;
    toggleCompare: (teacher: Teacher) => void;
    clearCompare: () => void;
    runCompare: () => void;
}

/** Floating bar listing the teachers picked for comparison. */
const CompareBar: React.FC<CompareBarProps> = ({ compareList, compareLoading, toggleCompare, clearCompare, runCompare }) => (
    <div className="compare-bar" role="region" aria-label="Teachers selected for comparison">
        <div className="compare-bar-info">
            <span className="compare-bar-count" aria-live="polite">{compareList.length}/3 selected</span>
            <div className="compare-bar-names">
                {compareList.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        className="compare-bar-name"
                        onClick={() => toggleCompare(t)}
                        aria-label={`Remove ${t.name} from comparison`}
                        title="Remove"
                    >
                        <span className="compare-bar-name-text">{t.name}</span> <span aria-hidden="true">✕</span>
                    </button>
                ))}
            </div>
        </div>
        <div className="compare-bar-actions">
            <button type="button" onClick={clearCompare} className="compare-clear-btn">Clear</button>
            <button type="button" onClick={runCompare} disabled={compareList.length < 2 || compareLoading} className="compare-go-btn">
                {compareLoading ? <><span className="spinner-small" aria-hidden="true"></span> Loading...</> : 'Compare'}
            </button>
        </div>
    </div>
);

export default CompareBar;
