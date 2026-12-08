import { useEffect, useState } from "react";
import { usePreferenceSetter } from "../../hooks/preferenceSetter";
import { Switch } from "../ui";
import {
  SegmentedControl,
  SettingsGroup,
  SettingsRow,
} from "./SettingsRow";

const SettingsPageGeneral = () => {
  const [listViewStyle, setListViewStyle] = useState("list");
  const [sortBy, setSortBy] = useState("date");
  const [orderBy, setOrderBy] = useState("descending");
  const [singleClickFolders, setSingleClickFolders] = useState("disabled");
  const [loadThumbnails, setLoadThumbnails] = useState("enabled");
  const { setPreferences } = usePreferenceSetter();

  const fileListStyleChange = (value: string) => {
    setListViewStyle(value);
    if (value === "list") {
      window.localStorage.setItem("list-mode", "true");
    } else {
      window.localStorage.removeItem("list-mode");
    }
    setPreferences();
  };

  const sortByChange = (value: string) => {
    setSortBy(value);
    if (value === "name") {
      window.localStorage.setItem("sort-name", "true");
    } else {
      window.localStorage.removeItem("sort-name");
    }
    setPreferences();
  };

  const orderByChange = (value: string) => {
    setOrderBy(value);

    if (value === "ascending") {
      window.localStorage.setItem("order-asc", "true");
    } else {
      window.localStorage.removeItem("order-asc");
    }
    setPreferences();
  };

  const singleClickFoldersChange = (enabled: boolean) => {
    const value = enabled ? "enabled" : "disabled";
    setSingleClickFolders(value);

    if (value === "enabled") {
      window.localStorage.setItem("single-click-folders", "true");
    } else {
      window.localStorage.removeItem("single-click-folders");
    }
    setPreferences();
  };

  const loadThumbnailsChange = (enabled: boolean) => {
    const value = enabled ? "enabled" : "disabled";
    setLoadThumbnails(value);

    if (value === "disabled") {
      window.localStorage.setItem("not-load-thumbnails", "true");
    } else {
      window.localStorage.removeItem("not-load-thumbnails");
    }
    setPreferences();
  };

  useEffect(() => {
    const listModeLocalStorage = window.localStorage.getItem("list-mode");
    const listModeEnabled = listModeLocalStorage === "true";

    const sortByLocalStorage = window.localStorage.getItem("sort-name");
    const sortByNameEnabled = sortByLocalStorage === "true";

    const orderByLocalStorage = window.localStorage.getItem("order-asc");
    const orderByAscendingEnabled = orderByLocalStorage === "true";

    const singleClickFoldersLocalStorage = window.localStorage.getItem(
      "single-click-folders"
    );
    const singleClickFoldersEnabled = singleClickFoldersLocalStorage === "true";

    const loadThumbnailsLocalStorage = window.localStorage.getItem(
      "not-load-thumbnails"
    );
    const loadThumbnailsDisabled = loadThumbnailsLocalStorage === "true";

    setListViewStyle(listModeEnabled ? "list" : "grid");
    setSortBy(sortByNameEnabled ? "name" : "date");
    setOrderBy(orderByAscendingEnabled ? "ascending" : "descending");
    setSingleClickFolders(singleClickFoldersEnabled ? "enabled" : "disabled");
    setLoadThumbnails(loadThumbnailsDisabled ? "disabled" : "enabled");
  }, []);

  return (
    <div className="settings-section" role="tabpanel" aria-labelledby="settings-tab-general">
      <h2 className="settings-section__title">General</h2>

      <SettingsGroup title="Display">
        <SettingsRow
          label="File layout"
          description="Default view for folders and search results"
        >
          <SegmentedControl
            label="File layout"
            value={listViewStyle}
            onChange={fileListStyleChange}
            options={[
              { value: "grid", label: "Grid", icon: "grid-view" },
              { value: "list", label: "List", icon: "list-view" },
            ]}
          />
        </SettingsRow>
        <SettingsRow
          label="File thumbnails"
          description="Show image and video previews when available"
        >
          <Switch
            checked={loadThumbnails === "enabled"}
            onChange={loadThumbnailsChange}
            aria-label="File thumbnails"
          />
        </SettingsRow>
        <SettingsRow
          label="Open folders with one click"
          description="Otherwise, double-click to open a folder"
        >
          <Switch
            checked={singleClickFolders === "enabled"}
            onChange={singleClickFoldersChange}
            aria-label="Open folders with one click"
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Sorting">
        <SettingsRow
          label="Sort files by"
          description="Choose the primary ordering for files"
        >
          <SegmentedControl
            label="Sort files by"
            value={sortBy}
            onChange={sortByChange}
            options={[
              { value: "date", label: "Date" },
              { value: "name", label: "Name" },
            ]}
          />
        </SettingsRow>
        <SettingsRow
          label="Sort direction"
          description="Set the default ascending or descending order"
        >
          <SegmentedControl
            label="Sort direction"
            value={orderBy}
            onChange={orderByChange}
            options={[
              { value: "descending", label: "Descending", icon: "arrow-downward" },
              { value: "ascending", label: "Ascending", icon: "arrow-upward" },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
};

export default SettingsPageGeneral;
