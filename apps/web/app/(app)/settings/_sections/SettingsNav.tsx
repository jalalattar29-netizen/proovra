"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * The Settings shell's own navigation.
 *
 * Separate from the global app sidebar and rendered inside the page, because
 * Settings is a destination with its own map. On desktop it is a sticky rail;
 * below the two-column breakpoint it collapses to one labelled control.
 *
 * That control is `AppListbox`, the same canonical listbox every other
 * selector in the authenticated product uses. It was a native `<select>`,
 * chosen because it needs no portal or scroll lock — but the option list a
 * native select opens is drawn by the OS, so at 390 the ONE control on the
 * page was the one thing that could not look like the product. The canonical
 * listbox carries the full WAI-ARIA listbox contract (roving
 * `aria-activedescendant`, Escape-to-close with focus returned to the
 * trigger, Home/End, outside-click) and escapes clipping ancestors through
 * `AppAnchoredOverlay`, so nothing is given up by moving to it.
 *
 * The model is resolved once by `resolveSettingsNavigation` — this component
 * decides nothing about who may see what.
 */

import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import type {
  SettingsNavModel,
  SettingsPaneId,
} from "../../../../lib/settings/settingsNavigation";

export function SettingsNav({
  model,
  active,
  onSelect,
}: {
  model: SettingsNavModel;
  active: SettingsPaneId;
  onSelect: (pane: SettingsPaneId) => void;
}) {
  const expansionCopy = useExpansionCopy();
  const flat: Array<{ id: SettingsPaneId; label: string; group?: string }> = [
    { id: model.overview.id, label: expansionCopy.text(model.overview.label) },
    ...model.groups.flatMap((g) =>
      g.items.map((i) => ({ id: i.id, label: expansionCopy.text(i.label), group: expansionCopy.text(g.label) })),
    ),
  ];

  return (
    <nav data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="set-nav" aria-label={expansionCopy.text("Settings sections")} data-settings-nav>
      {/* NARROW: one labelled control, keyboard-complete. */}
      <div className="set-nav__mobile">
        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          className="set-nav__mobile-label"
          id="settings-section-select-label"
        >{expansionCopy.text("Settings section")}</span>
        <div className="set-nav__select" data-settings-nav-select>
          <AppListbox
            id="settings-section-select"
            value={active}
            options={flat.map((item) => ({
              value: item.id,
              label: item.group ? `${item.group} — ${item.label}` : item.label,
            }))}
            onChange={(next) => onSelect(next as SettingsPaneId)}
            ariaLabelledby="settings-section-select-label" wrapValue={expansionCopy.locale === "de"}
          />
        </div>
      </div>

      {/* WIDE: the rail. */}
      <div className="set-nav__rail">
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-nav__title">{expansionCopy.text("Settings")}</p>

        <ul className="set-nav__list">
          <li>
            <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              className="set-nav__item"
              aria-current={active === "overview" ? "page" : undefined}
              onClick={() => onSelect("overview")}
              data-settings-nav-item="overview"
            >
              {expansionCopy.text(model.overview.label)}
            </button>
          </li>
        </ul>

        {model.groups.map((group) => (
          <div key={group.id} className="set-nav__group">
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="set-nav__group-label">{expansionCopy.text(group.label)}</p>
            <ul className="set-nav__list">
              {group.items.map((item) => (
                <li key={item.id}>
                  <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    className="set-nav__item"
                    aria-current={active === item.id ? "page" : undefined}
                    onClick={() => onSelect(item.id)}
                    data-settings-nav-item={item.id}
                  >
                    {expansionCopy.text(item.label)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}

      </div>
    </nav>
  );
}

export default SettingsNav;
