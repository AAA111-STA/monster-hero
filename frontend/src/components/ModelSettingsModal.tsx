import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { kernelCommand } from '../api';
import type { I18nStrings } from '../i18n';
import type {
  ModelProfile,
  ModelProtocol,
  ModelServiceType,
  ThinkingEffort,
} from '../types';

interface ModelSettingsModalProps {
  t: I18nStrings;
  open: boolean;
  profiles: ModelProfile[];
  activeProfileId: string | null;
  onClose: () => void;
  onSaveProfile: (profile: ModelProfile, activate: boolean) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
}

function createEmptyProfile(): ModelProfile {
  return {
    profileId: `prof_${Date.now().toString(36)}`,
    profileName: 'DeepSeek Chat',
    serviceType: 'cloud',
    preset: 'DeepSeek',
    provider: 'deepseek',
    modelId: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    api: 'openai-completions',
    contextWindow: 128000,
    maxTokens: 8192,
    thinking: 'auto',
    supportsImages: null,
    cost: { currency: '¥', input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0 },
  };
}

const PRESETS: Record<
  string,
  Partial<ModelProfile>
> = {
  DeepSeek: {
    serviceType: 'cloud',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    modelId: 'deepseek-chat',
    profileName: 'DeepSeek Chat',
    api: 'openai-completions',
    contextWindow: 128000,
    maxTokens: 8192,
    thinking: 'auto',
  },
  Bailian: {
    serviceType: 'cloud',
    provider: 'bailian',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelId: 'qwen-plus',
    profileName: 'Qwen Plus',
    api: 'openai-completions',
    contextWindow: 128000,
    maxTokens: 8192,
    thinking: 'auto',
  },
  Gemini: {
    serviceType: 'cloud',
    provider: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelId: 'gemini-2.5-flash',
    profileName: 'Gemini 2.5 Flash',
    api: 'openai-completions',
    contextWindow: 1000000,
    maxTokens: 8192,
    thinking: 'auto',
  },
  OpenAI: {
    serviceType: 'cloud',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    modelId: 'gpt-4o-mini',
    profileName: 'GPT-4o Mini',
    api: 'openai-responses',
    contextWindow: 128000,
    maxTokens: 8192,
    thinking: 'auto',
  },
  Ollama: {
    serviceType: 'local',
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modelId: 'qwen2.5-coder:7b',
    profileName: 'Ollama Local',
    api: 'ollama-chat',
    apiKey: '',
    contextWindow: 32768,
    maxTokens: 4096,
    thinking: 'none',
  },
};

export const ModelSettingsModal: React.FC<ModelSettingsModalProps> = ({
  t,
  open,
  profiles,
  activeProfileId,
  onClose,
  onSaveProfile,
  onDeleteProfile,
}) => {
  const [draft, setDraft] = useState<ModelProfile>(createEmptyProfile());
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discoverFilter, setDiscoverFilter] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const active = profiles.find((p) => p.profileId === activeProfileId) || profiles[0];
    setDraft(active ? { ...active } : createEmptyProfile());
    setDiscovered([]);
    setDiscoverOpen(false);
    setDiscoverFilter('');
    setStatus(null);
  }, [open, profiles, activeProfileId]);

  if (!open) return null;

  const applyPreset = (key: string) => {
    const p = PRESETS[key];
    if (!p) return;
    setDraft((prev) => ({
      ...prev,
      ...p,
      preset: key,
    }));
  };

  const handleDiscover = async () => {
    if (!draft.baseUrl.trim()) return;
    setDiscovering(true);
    setStatus(null);
    try {
      const res = await kernelCommand<{ models?: Array<{ id?: string; modelId?: string } | string> }>(
        'discover_models',
        { model: draft },
        30000
      );
      const ids = (res.result?.models || [])
        .map((m) => (typeof m === 'string' ? m : m.id || m.modelId || ''))
        .filter(Boolean);
      setDiscovered(ids);
      setDiscoverFilter('');
      setDiscoverOpen(ids.length > 0);
      if (ids.length && !draft.modelId) {
        setDraft((prev) => ({ ...prev, modelId: ids[0] }));
      }
      setStatus(
        ids.length > 0
          ? `${t.modelDiscover}：${ids.length}`
          : '未从该服务地址获取到可用模型 ID，请检查服务地址、协议或密钥。'
      );
    } catch (e) {
      setDiscoverOpen(false);
      setStatus(String(e).replace(/^Error:\s*/i, ''));
    } finally {
      setDiscovering(false);
    }
  };

  const handleSave = async () => {
    if (!draft.modelId.trim() || !draft.baseUrl.trim()) return;
    setSaving(true);
    setStatus(null);
    try {
      await onSaveProfile(
        {
          ...draft,
          profileName: draft.profileName.trim() || draft.modelId.trim(),
          modelId: draft.modelId.trim(),
          baseUrl: draft.baseUrl.trim(),
        },
        true
      );
      onClose();
    } catch (e) {
      setStatus(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>{t.modelDialogTitle}</span>
          <button className="icon-btn" onClick={onClose} title={t.modelClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body-grid">
          {/* Left Saved Profiles */}
          <div className="modal-profiles">
            <div className="prop-label-row" style={{ marginBottom: 6 }}>
              <span className="prop-label" style={{ marginBottom: 0 }}>
                {t.modelProfiles}
              </span>
              <button
                className="icon-btn"
                onClick={() => setDraft(createEmptyProfile())}
                title={t.modelAddProfile}
              >
                <Plus size={13} />
              </button>
            </div>
            <div className="modal-profile-list">
              {profiles.map((p) => (
                <div
                  key={p.profileId}
                  className={`list-item ${draft.profileId === p.profileId ? 'active' : ''}`}
                  onClick={() => setDraft({ ...p })}
                >
                  <span className="list-item-label" title={p.modelId}>
                    {p.profileName || p.modelId}
                  </span>
                  <button
                    className="icon-btn list-item-action"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onDeleteProfile(p.profileId);
                    }}
                    title={t.modelDeleteProfile}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Right Form */}
          <div className="modal-form">
            <div className="preset-row">
              {Object.keys(PRESETS).map((k) => (
                <button key={k} className="mini-chip" onClick={() => applyPreset(k)}>
                  {k}
                </button>
              ))}
            </div>

            <div className="form-grid-2">
              <label className="form-field">
                <span>{t.modelAccessMode}</span>
                <select
                  className="prop-select"
                  value={draft.serviceType}
                  onChange={(e) =>
                    setDraft({ ...draft, serviceType: e.target.value as ModelServiceType })
                  }
                >
                  <option value="cloud">{t.modelModeCloud}</option>
                  <option value="relay">{t.modelModeRelay}</option>
                  <option value="local">{t.modelModeLocal}</option>
                </select>
              </label>

              <label className="form-field">
                <span>{t.modelProtocol}</span>
                <select
                  className="prop-select"
                  value={draft.api}
                  onChange={(e) => setDraft({ ...draft, api: e.target.value as ModelProtocol })}
                >
                  <option value="openai-completions">openai-completions</option>
                  <option value="openai-responses">openai-responses</option>
                  <option value="ollama-chat">ollama-chat</option>
                  <option value="anthropic-messages">anthropic-messages</option>
                  <option value="google-generative-ai">google-generative-ai</option>
                </select>
              </label>

              <label className="form-field">
                <span>{t.modelAlias}</span>
                <input
                  className="prop-input"
                  value={draft.profileName}
                  onChange={(e) => setDraft({ ...draft, profileName: e.target.value })}
                />
              </label>

              <label className="form-field" style={{ position: 'relative' }}>
                <span>{t.modelId}</span>
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    className="prop-input"
                    style={{ fontFamily: 'var(--font-mono)' }}
                    value={draft.modelId}
                    onFocus={() => {
                      if (discovered.length > 0) setDiscoverOpen(true);
                    }}
                    onChange={(e) => setDraft({ ...draft, modelId: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void handleDiscover()}
                    disabled={discovering}
                    title={t.modelDiscover}
                  >
                    <RefreshCw size={12} className={discovering ? 'spin' : ''} />
                  </button>
                </div>
                {discoverOpen && discovered.length > 0 && (
                  <div className="model-discover-dropdown" onClick={(e) => e.stopPropagation()}>
                    <div className="model-discover-head">
                      <input
                        className="prop-input"
                        style={{ height: 24, fontSize: 11, fontFamily: 'var(--font-mono)' }}
                        placeholder="筛选模型 ID…"
                        value={discoverFilter}
                        onChange={(e) => setDiscoverFilter(e.target.value)}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setDiscoverOpen(false)}
                        title={t.modelClose}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <div className="model-discover-list">
                      {discovered
                        .filter(
                          (id) =>
                            !discoverFilter.trim() ||
                            id.toLowerCase().includes(discoverFilter.trim().toLowerCase())
                        )
                        .map((id) => (
                          <button
                            type="button"
                            key={id}
                            className={`model-discover-item ${draft.modelId === id ? 'active' : ''}`}
                            onClick={() => {
                              setDraft((prev) => ({ ...prev, modelId: id }));
                              setDiscoverOpen(false);
                            }}
                          >
                            {id}
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </label>
            </div>

            <label className="form-field">
              <span>{t.modelBaseUrl}</span>
              <input
                className="prop-input"
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
              />
            </label>

            <label className="form-field">
              <span>{t.modelApiKey}</span>
              <input
                className="prop-input"
                type="password"
                placeholder={t.modelApiKeyHint}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
              />
            </label>

            <div className="form-grid-2">
              <label className="form-field">
                <span>{t.modelContextWindow}</span>
                <input
                  className="prop-input"
                  type="number"
                  step={4096}
                  min={4096}
                  value={draft.contextWindow}
                  onChange={(e) => setDraft({ ...draft, contextWindow: Number(e.target.value) || 32768 })}
                />
              </label>

              <label className="form-field">
                <span>{t.modelMaxTokens}</span>
                <input
                  className="prop-input"
                  type="number"
                  step={512}
                  min={256}
                  value={draft.maxTokens}
                  onChange={(e) => setDraft({ ...draft, maxTokens: Number(e.target.value) || 4096 })}
                />
              </label>

              <label className="form-field">
                <span>{t.modelThinking}</span>
                <select
                  className="prop-select"
                  value={draft.thinking}
                  onChange={(e) => setDraft({ ...draft, thinking: e.target.value as ThinkingEffort })}
                >
                  <option value="auto">{t.modelThinkingAuto}</option>
                  <option value="none">{t.modelThinkingNone}</option>
                  <option value="low">{t.modelThinkingLow}</option>
                  <option value="medium">{t.modelThinkingMedium}</option>
                  <option value="high">{t.modelThinkingHigh}</option>
                </select>
              </label>

              <label className="form-field">
                <span>{t.modelVision}</span>
                <select
                  className="prop-select"
                  value={draft.supportsImages === null ? 'auto' : draft.supportsImages ? 'yes' : 'no'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      supportsImages: e.target.value === 'auto' ? null : e.target.value === 'yes',
                    })
                  }
                >
                  <option value="auto">{t.modelVisionAuto}</option>
                  <option value="yes">{t.modelVisionYes}</option>
                  <option value="no">{t.modelVisionNo}</option>
                </select>
              </label>

              <label className="form-field">
                <span>{t.modelCurrency}</span>
                <select
                  className="prop-select"
                  value={draft.cost?.currency || '$'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      cost: {
                        currency: e.target.value as '$' | '¥' | '€',
                        input: draft.cost?.input ?? 0,
                        output: draft.cost?.output ?? 0,
                        cacheRead: draft.cost?.cacheRead ?? 0,
                        cacheWrite: 0,
                      },
                    })
                  }
                >
                  <option value="$">$ USD</option>
                  <option value="¥">¥ CNY</option>
                  <option value="€">€ EUR</option>
                </select>
              </label>
            </div>

            <div className="form-field">
              <span>{t.modelPriceUnit}</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                <input
                  className="prop-input"
                  type="number"
                  step={0.1}
                  min={0}
                  value={draft.cost?.input ?? 0}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      cost: {
                        currency: draft.cost?.currency || '$',
                        input: Number(e.target.value) || 0,
                        output: draft.cost?.output ?? 0,
                        cacheRead: draft.cost?.cacheRead ?? 0,
                        cacheWrite: 0,
                      },
                    })
                  }
                />
                <input
                  className="prop-input"
                  type="number"
                  step={0.1}
                  min={0}
                  value={draft.cost?.output ?? 0}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      cost: {
                        currency: draft.cost?.currency || '$',
                        input: draft.cost?.input ?? 0,
                        output: Number(e.target.value) || 0,
                        cacheRead: draft.cost?.cacheRead ?? 0,
                        cacheWrite: 0,
                      },
                    })
                  }
                />
                <input
                  className="prop-input"
                  type="number"
                  step={0.1}
                  min={0}
                  value={draft.cost?.cacheRead ?? 0}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      cost: {
                        currency: draft.cost?.currency || '$',
                        input: draft.cost?.input ?? 0,
                        output: draft.cost?.output ?? 0,
                        cacheRead: Number(e.target.value) || 0,
                        cacheWrite: 0,
                      },
                    })
                  }
                />
              </div>
            </div>

            {status && <div className="inline-note">{status}</div>}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            {t.modelClose}
          </button>
          <button
            className="btn btn-primary"
            onClick={() => void handleSave()}
            disabled={saving || !draft.modelId.trim() || !draft.baseUrl.trim()}
          >
            {t.modelSaveUse}
          </button>
        </div>
      </div>
    </div>
  );
};
