import { useState } from 'react';
import ModalShell from './ModalShell';
import ModelPreview from './ModelPreview';
import { LIBRARY_MODELS, defaultModelParams } from '../../shared/library.js';

interface LibraryDialogProps {
  readOnly: boolean;
  onPlace: (templateId: string, params?: Record<string, number>) => void;
  onClose: () => void;
}

const groups = [
  ['建筑与景观', 'pavilion-oct', 'stone-arch-bridge', 'garden-greenhouse', 'slatted-park-bench'],
  ['生活用品', 'blue-white-vase', 'football', 'caged-desk-fan', 'articulated-desk-lamp'],
  ['机械零件', 'bracket', 'four-hole-mounting-plate', 'flanged-pipe-elbow', 'gear', 'pipe', 'screwdriver'],
];
const category = (id: string) => groups.find((items) => items.includes(id))?.[0] ?? '交通与设备';

export default function LibraryDialog({ readOnly, onPlace, onClose }: LibraryDialogProps) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [active, setActive] = useState(LIBRARY_MODELS[0]?.id);
  const [edits, setEdits] = useState<Record<string, Record<string, number>>>({});
  const entries = LIBRARY_MODELS.filter(({ name, id, summary }) => (!group || category(id) === group)
    && [name, id, summary].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const current = entries.find(({ id }) => id === active) ?? entries[0];
  function place(id: string) {
    if (readOnly) return;
    onPlace(id, edits[id]);
    onClose();
  }

  return (
    <ModalShell cardClassName="modal-card library-dialog" cardStyle={{ width: 'min(1100px, 95vw)' }} ariaLabel="模型库">
      <div className="modal-head">
        <div><strong>模型库</strong><span>{entries.length} 个造型 · 双击卡片放置</span></div>
        <button className="modal-close" onClick={onClose} aria-label="关闭">✕</button>
      </div>
      <div className="library-tools">
        <input aria-label="搜索模型" type="search" placeholder="搜索名称、用途或编号" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="模型分类" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">全部分类</option>
          {[...new Set(LIBRARY_MODELS.map(({ id }) => category(id)))].map((name) => <option key={name}>{name}</option>)}
        </select>
      </div>
      <div className="modal-body library-content">
        <div className="library-grid">
          {!current && <p>没有匹配的模型</p>}
          {entries.map(({ id, name, params }) => (
            <button key={id} type="button" className={`library-card${current?.id === id ? ' active' : ''}`}
              aria-pressed={current?.id === id} onClick={() => setActive(id)} onDoubleClick={() => place(id)}>
              <img loading="lazy" src={`/library/${id}.png`} alt="" />
              <span className="library-card-name">{name}</span>
              <span className="library-card-meta">{params.length ? `${params.length} 个参数` : '静态特征树'}</span>
            </button>
          ))}
        </div>
        {current && <aside className="library-detail">
          <strong>{current.name}</strong>
          <ModelPreview id={current.id} params={edits[current.id]} />
          <p>{current.summary}</p>
          {current.params.map(({ key, label, min, max, step, default: initial, unit }) => {
            const value = edits[current.id]?.[key] ?? initial;
            return <label key={key}>
              <span>{label}</span><output>{unit === 'length' ? `${Number((value * 1000).toFixed(2))} mm` : value}</output>
              <input type="range" min={min} max={max} step={step} value={value}
                onChange={(e) => setEdits({ ...edits, [current.id]: {
                  ...(edits[current.id] ?? defaultModelParams(current.id)), [key]: e.target.valueAsNumber,
                } })} />
            </label>;
          })}
          {current.params.length > 0 && <button onClick={() => setEdits({ ...edits, [current.id]: defaultModelParams(current.id) })}>恢复默认参数</button>}
        </aside>}
      </div>
      <div className="modal-foot library-foot">
        <span>{readOnly ? '当前角色仅可预览' : '放置到当前标高，自动避开已有造型'}</span>
        <button className="primary" disabled={readOnly || !current} onClick={() => current && place(current.id)}>放置到当前标高</button>
      </div>
    </ModalShell>
  );
}
