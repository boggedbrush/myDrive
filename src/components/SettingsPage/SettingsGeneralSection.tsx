import { useEffect, useState } from "react";
import { usePreferenceSetter } from "../../hooks/preferenceSetter";

const SettingsPageGeneral = () => {
  const [listViewStyle, setListViewStyle] = useState("list");
  const [sortBy, setSortBy] = useState("date");
  const [orderBy, setOrderBy] = useState("descending");
  const [singleClickFolders, setSingleClickFolders] = useState("disabled");
  const [loadThumbnails, setLoadThumbnails] = useState("enabled");
  const { setPreferences } = usePreferenceSetter();

  const fileListStyleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    setListViewStyle(value);
    if (value === "list") {
      window.localStorage.setItem("list-mode", "true");
    } else {
      window.localStorage.removeItem("list-mode");
    }
    setPreferences();
  };

  const sortByChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    setSortBy(value);
    if (value === "name") {
      window.localStorage.setItem("sort-name", "true");
    } else {
      window.localStorage.removeItem("sort-name");
    }
    setPreferences();
  };

  const orderByChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    setOrderBy(value);

    if (value === "ascending") {
      window.localStorage.setItem("order-asc", "true");
    } else {
      window.localStorage.removeItem("order-asc");
    }
    setPreferences();
  };

  const singleClickFoldersChange = (
    e: React.ChangeEvent<HTMLSelectElement>
  ) => {
    const value = e.target.value;
    setSingleClickFolders(value);

    if (value === "enabled") {
      window.localStorage.setItem("single-click-folders", "true");
    } else {
      window.localStorage.removeItem("single-click-folders");
    }
    setPreferences();
  };

  const loadThumbnailsChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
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
    <section
      className="drive-settings-section"
      aria-labelledby="general-settings-title"
    >
      <header className="drive-settings-section__header">
        <h2 id="general-settings-title">General</h2>
        <p>Choose how files are displayed and opened.</p>
      </header>

      <div className="drive-settings-group">
        <div className="drive-settings-row">
          <label className="drive-settings-row__copy" htmlFor="file-layout">
            <h3>File layout</h3>
            <p>Default view for folders and search results</p>
          </label>
          <select
            id="file-layout"
            value={listViewStyle}
            onChange={fileListStyleChange}
            className="drive-settings-select"
          >
            <option value="grid">Grid</option>
            <option value="list">List</option>
          </select>
        </div>
        <div className="drive-settings-row">
          <label className="drive-settings-row__copy" htmlFor="file-sort">
            <h3>Sort files by</h3>
            <p>Choose the primary ordering for files</p>
          </label>
          <select
            id="file-sort"
            value={sortBy}
            onChange={sortByChange}
            className="drive-settings-select"
          >
            <option value="date">Date</option>
            <option value="name">Name</option>
          </select>
        </div>
        <div className="drive-settings-row">
          <label className="drive-settings-row__copy" htmlFor="file-order">
            <h3>Sort direction</h3>
            <p>Set the default ascending or descending order</p>
          </label>
          <select
            id="file-order"
            value={orderBy}
            onChange={orderByChange}
            className="drive-settings-select"
          >
            <option value="descending">Descending</option>
            <option value="ascending">Ascending</option>
          </select>
        </div>
        <div className="drive-settings-row">
          <label className="drive-settings-row__copy" htmlFor="folder-open">
            <h3>Open folders with one click</h3>
            <p>Otherwise, double-click to open a folder</p>
          </label>
          <select
            id="folder-open"
            value={singleClickFolders}
            onChange={singleClickFoldersChange}
            className="drive-settings-select"
          >
            <option value="disabled">Disabled</option>
            <option value="enabled">Enabled</option>
          </select>
        </div>
        <div className="drive-settings-row">
          <label className="drive-settings-row__copy" htmlFor="thumbnails">
            <h3>File thumbnails</h3>
            <p>Show image and video previews when available</p>
          </label>
          <select
            id="thumbnails"
            value={loadThumbnails}
            onChange={loadThumbnailsChange}
            className="drive-settings-select"
          >
            <option value="enabled">Enabled</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>
      </div>
    </section>
  );
};

export default SettingsPageGeneral;
