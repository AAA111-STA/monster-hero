import React, { useEffect, useState } from 'react';
import { Blocks, Cpu, Mic, Shield, Sliders, X } from 'lucide-react';
import { kernelCommand } from '../api';
import type { I18nStrings, UiLocale, UiTheme } from '../i18n';
import type { AgentPreferences, AgentSettingsData, FollowUpBehavior, ModelProfile, PermissionMode } from '../types';

interface AgentSettingsModalProps {
  t: I18nStrings;
  open: boolean;
  locale: UiLocale;
  theme: UiTheme;
  settings: AgentSettingsData;
  activeProfile: ModelProfile | null;
  kernelReady: boolean;
  onClose: () => void;
  onSaveSettings: (patch: Partial<AgentSettingsData>) => Promise<void>;
  onChangeLocale: (next: UiLocale) => void;
  onChangeTheme: (next: UiTheme) => void;
  onOpenModels: () => void;
  onOpenPlugins: () => void;
}

type SettingsCat = 'general' | 'models' | 'permissions' | 'voice' | 'extensions';

const DEFAULT_PREFS: AgentPreferences = {
  showUsage: true,
  showContextUsage: true,
  colorfulWidgets: true,
  showWeather: true,
  weatherCity: '北京',
  followUpBehavior: 'steer',
  speechLanguage: 'zh-CN',
};

export const AgentSettingsModal: React.FC<AgentSettingsModalProps> = ({
  t,
  open,
  locale,
  theme,
  settings,
  activeProfile,
  kernelReady,
  onClose,
  onSaveSettings,
  onChangeLocale,
  onChangeTheme,
  onOpenModels,
  onOpenPlugins,
}) => {
  const [cat, setCat] = useState<SettingsCat>('general');
  const [prefs, setPrefs] = useState<AgentPreferences>(DEFAULT_PREFS);
  const [permMode, setPermMode] = useState<PermissionMode>('ask');

  useEffect(() => {
    if (!open) return;
    setPrefs({ ...DEFAULT_PREFS, ...(settings.preferences || {}) });
    setPermMode(settings.permissionMode || 'ask');
  }, [open, settings]);

  if (!open) return null;

  const handleSave = async () => {
    await onSaveSettings({ permissionMode: permMode, preferences: prefs });
    if (kernelReady) {
      await kernelCommand('set_permissions', { permissions: { mode: permMode } }).catch(() => {});
    }
    onClose();
  };

  const categories: Array<{ id: SettingsCat; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: t.settingsCatGeneral, icon: <Sliders size={13} /> },
    { id: 'models', label: t.settingsCatModels, icon: <Cpu size={13} /> },
    { id: 'permissions', label: t.settingsCatPermissions, icon: <Shield size={13} /> },
    { id: 'voice', label: t.settingsCatVoice, icon: <Mic size={13} /> },
    { id: 'extensions', label: t.settingsCatExtensions, icon: <Blocks size={13} /> },
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>{t.agentSettingsTitle}</span>
          <button className="icon-btn" onClick={onClose} title={t.modelClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body-grid">
          <div className="modal-profiles">
            <div className="modal-profile-list">
              {categories.map((c) => (
                <div
                  key={c.id}
                  className={`list-item ${cat === c.id ? 'active' : ''}`}
                  onClick={() => setCat(c.id)}
                >
                  {c.icon}
                  <span>{c.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="modal-form">
            {cat === 'general' && (
              <>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={prefs.showUsage}
                    onChange={(e) => setPrefs({ ...prefs, showUsage: e.target.checked })}
                  />
                  <span>{t.settingsShowUsage}</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={prefs.showContextUsage}
                    onChange={(e) => setPrefs({ ...prefs, showContextUsage: e.target.checked })}
                  />
                  <span>{t.settingsShowContext}</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={prefs.colorfulWidgets}
                    onChange={(e) => setPrefs({ ...prefs, colorfulWidgets: e.target.checked })}
                  />
                  <span>{t.settingsColorfulWidgets}</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={prefs.showWeather}
                    onChange={(e) => setPrefs({ ...prefs, showWeather: e.target.checked })}
                  />
                  <span>{t.settingsShowWeather}</span>
                </label>

                <div className="form-grid-2">
                  <label className="form-field">
                    <span>{t.settingsWeatherCity}</span>
                    <input
                      className="prop-input"
                      value={prefs.weatherCity}
                      onChange={(e) => setPrefs({ ...prefs, weatherCity: e.target.value })}
                    />
                  </label>
                  <label className="form-field">
                    <span>{t.settingsFollowUp}</span>
                    <select
                      className="prop-select"
                      value={prefs.followUpBehavior}
                      onChange={(e) => setPrefs({ ...prefs, followUpBehavior: e.target.value as FollowUpBehavior })}
                    >
                      <option value="steer">{t.settingsFollowUpSteer}</option>
                      <option value="followUp">{t.settingsFollowUpQueue}</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>{t.settingsUiLanguage}</span>
                    <select
                      className="prop-select"
                      value={locale}
                      onChange={(e) => onChangeLocale(e.target.value as UiLocale)}
                    >
                      <option value="zh">简体中文</option>
                      <option value="en">English</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>{t.settingsUiTheme}</span>
                    <select
                      className="prop-select"
                      value={theme}
                      onChange={(e) => onChangeTheme(e.target.value as UiTheme)}
                    >
                      <option value="dark">{t.settingsThemeDark}</option>
                      <option value="light">{t.settingsThemeLight}</option>
                    </select>
                  </label>
                </div>
              </>
            )}

            {cat === 'models' && (
              <>
                <div className="inline-note">
                  <strong>{activeProfile ? activeProfile.profileName : t.agentNoModel}</strong>
                  {activeProfile && (
                    <div style={{ marginTop: 4, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                      {activeProfile.modelId} · {activeProfile.api} · {activeProfile.contextWindow.toLocaleString()} / {activeProfile.maxTokens.toLocaleString()}
                    </div>
                  )}
                </div>
                <div>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      onClose();
                      onOpenModels();
                    }}
                  >
                    <Cpu size={13} />
                    <span>{t.settingsManageModels}</span>
                  </button>
                </div>
              </>
            )}

            {cat === 'permissions' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(['ask', 'assist', 'full'] as PermissionMode[]).map((mode) => {
                  const title =
                    mode === 'ask' ? t.agentPermAsk : mode === 'assist' ? t.agentPermAssist : t.agentPermFull;
                  const desc =
                    mode === 'ask'
                      ? t.agentPermAskDesc
                      : mode === 'assist'
                      ? t.agentPermAssistDesc
                      : t.agentPermFullDesc;
                  return (
                    <label
                      key={mode}
                      className={`perm-choice-card ${permMode === mode ? 'active' : ''} ${mode === 'full' ? 'danger' : ''}`}
                    >
                      <input
                        type="radio"
                        name="permMode"
                        checked={permMode === mode}
                        onChange={() => setPermMode(mode)}
                      />
                      <div>
                        <div className="perm-choice-title">{title}</div>
                        <div className="perm-choice-desc">{desc}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {cat === 'voice' && (
              <label className="form-field">
                <span>{t.settingsSpeechLang}</span>
                <select
                  className="prop-select"
                  value={prefs.speechLanguage}
                  onChange={(e) => setPrefs({ ...prefs, speechLanguage: e.target.value })}
                >
                  <option value="zh-CN">简体中文（zh-CN）</option>
                  <option value="en-US">English (en-US)</option>
                  <option value="zh-TW">繁體中文（zh-TW）</option>
                </select>
              </label>
            )}

            {cat === 'extensions' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="inline-note">
                  {t.navPlugins} · {kernelReady ? t.agentKernelStatusOnline : t.agentKernelStatusOffline}
                </div>
                <div>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      onClose();
                      onOpenPlugins();
                    }}
                  >
                    <Blocks size={13} />
                    <span>{t.settingsOpenPlugins}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            {t.modelClose}
          </button>
          <button className="btn btn-primary" onClick={() => void handleSave()}>
            {t.settingsSaveClose}
          </button>
        </div>
      </div>
    </div>
  );
};
