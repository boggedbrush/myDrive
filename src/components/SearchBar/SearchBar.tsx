import {
  KeyboardEvent,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAppDispatch } from "../../hooks/store";
import { useSearchSuggestions } from "../../hooks/files";
import debounce from "../../utils/debounce";
import { useLocation, useNavigate } from "react-router";
import { useClickOutOfBounds, useUtils } from "../../hooks/utils";
import SearchBarItem from "../SearchBarItem/SearchBarItem";
import { FolderInterface } from "../../types/folders";
import { FileInterface } from "../../types/file";
import classNames from "classnames";
import { closeDrawer } from "../../reducers/leftSection";
import { setPopupSelect } from "../../reducers/selected";
import IconButton from "../ui/IconButton";
import Icon from "../ui/Icon/Icon";
import { CircularProgress } from "../ui/Progress";
import { Menu, MenuItem, MenuLabel, useMenu } from "../ui/Menu";

type SearchScope = "drive" | "media" | "trash";

const isEditableTarget = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) ||
    !!el.closest("[role='dialog']")
  );
};

const SearchBar = memo(() => {
  const [searchText, setSearchText] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const dispatch = useAppDispatch();
  const [debouncedSearchText, setDebouncedSearchText] = useState("");
  const { data: searchSuggestions, isLoading: isLoadingSearchSuggestions } =
    useSearchSuggestions(debouncedSearchText);
  const navigate = useNavigate();
  const { isTrash, isMedia } = useUtils();
  const inputRef = useRef<HTMLInputElement>(null);
  const scopeMenu = useMenu();

  // Show the current query in the box on search routes (also after reload).
  const { pathname } = useLocation();
  useEffect(() => {
    const match = pathname.match(/^\/search(?:-trash|-media)?\/(.+)$/);
    setSearchText(match ? decodeURIComponent(match[1]) : "");
  }, [pathname]);

  const debouncedSetSearchText = useMemo(
    () => debounce(setDebouncedSearchText, 500),
    []
  );

  useEffect(() => {
    debouncedSetSearchText(searchText);
    return () => {
      debouncedSetSearchText.cancel();
    };
  }, [searchText, debouncedSetSearchText]);

  // "/" focuses search from anywhere (Drive shortcut).
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (
        e.key !== "/" ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        isEditableTarget(e.target)
      ) {
        return;
      }
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const resetState = () => {
    setSearchText("");
    setDebouncedSearchText("");
    setActiveIndex(-1);
  };

  const outOfContainerClick = useCallback(() => {
    setShowSuggestions(false);
  }, []);

  const { wrapperRef } = useClickOutOfBounds(outOfContainerClick);

  const scope: SearchScope = isMedia ? "media" : isTrash ? "trash" : "drive";

  const runSearch = (text: string, target: SearchScope) => {
    setShowSuggestions(false);
    setActiveIndex(-1);
    inputRef.current?.blur();
    if (target === "media") {
      navigate(text.length ? `/search-media/${text}` : "/media");
    } else if (target === "trash") {
      navigate(text.length ? `/search-trash/${text}` : "/trash");
    } else {
      navigate(text.length ? `/search/${text}` : "/home");
    }
  };

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(searchText, scope);
  };

  const onChangeSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchText(e.target.value);
    setShowSuggestions(true);
    setActiveIndex(-1);
  };

  const fileClick = (file: FileInterface) => {
    dispatch(setPopupSelect({ type: "file", file }));
    setShowSuggestions(false);
    resetState();
  };

  const folderClick = (folder: FolderInterface) => {
    if (!isTrash) {
      navigate(`/folder/${folder?._id}`);
    } else {
      navigate(`/folder-trash/${folder?._id}`);
    }
    setShowSuggestions(false);
    resetState();
  };

  const onFocus = () => {
    dispatch(closeDrawer());
    setShowSuggestions(true);
  };

  const folderList: FolderInterface[] = searchSuggestions?.folderList || [];
  const fileList: FileInterface[] = searchSuggestions?.fileList || [];
  const optionCount = folderList.length + fileList.length;
  const suggestionsOpen = showSuggestions && debouncedSearchText.length > 0;

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (suggestionsOpen) {
        setShowSuggestions(false);
      } else {
        inputRef.current?.blur();
      }
      return;
    }
    if (!suggestionsOpen || !optionCount) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % optionCount);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? optionCount - 1 : i - 1));
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      if (activeIndex < folderList.length) {
        folderClick(folderList[activeIndex]);
      } else {
        fileClick(fileList[activeIndex - folderList.length]);
      }
    }
  };

  const searchTextPlaceholder = (() => {
    if (isMedia) {
      return "Search in Media";
    } else if (isTrash) {
      return "Search in Trash";
    } else {
      return "Search in myDrive";
    }
  })();

  const optionId = (index: number) => `search-option-${index}`;

  return (
    <form
      onSubmit={onSearch}
      role="search"
      className={classNames("drive-search", {
        "drive-search--open": suggestionsOpen,
      })}
      ref={wrapperRef as unknown as React.RefObject<HTMLFormElement>}
    >
      <div className="drive-search__field">
        <span className="drive-search__leading">
          {isLoadingSearchSuggestions && debouncedSearchText.length > 0 ? (
            <CircularProgress size={20} strokeWidth={2.5} aria-label="Searching" />
          ) : (
            <IconButton type="submit" icon="search" label="Search" />
          )}
        </span>
        <input
          ref={inputRef}
          type="text"
          onChange={onChangeSearch}
          value={searchText}
          placeholder={searchTextPlaceholder}
          aria-label={searchTextPlaceholder}
          className="drive-search__input"
          onFocus={onFocus}
          onKeyDown={onInputKeyDown}
          id="search-bar"
          autoComplete="off"
          role="combobox"
          aria-expanded={suggestionsOpen}
          aria-controls="search-suggestions"
          aria-autocomplete="list"
          aria-activedescendant={
            suggestionsOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined
          }
        />
        <div className="drive-search__trailing">
          {searchText.length !== 0 && (
            <IconButton
              icon="close"
              label="Clear search"
              onClick={() => {
                resetState();
                inputRef.current?.focus();
              }}
            />
          )}
          <IconButton
            ref={scopeMenu.anchorRef}
            icon="tune"
            label="Search options"
            aria-haspopup="menu"
            aria-expanded={scopeMenu.open}
            onClick={scopeMenu.toggle}
          />
        </div>
      </div>

      {suggestionsOpen && (
        <div
          id="search-suggestions"
          role="listbox"
          aria-label="Search suggestions"
          className="drive-search__suggestions"
        >
          {isLoadingSearchSuggestions && !searchSuggestions && (
            <div className="drive-search__status">Searching…</div>
          )}
          {searchSuggestions && optionCount === 0 && (
            <div className="drive-search__status">No results</div>
          )}
          {folderList.map((folder, index) => (
            <SearchBarItem
              type="folder"
              folder={folder}
              folderClick={folderClick}
              fileClick={fileClick}
              key={folder._id}
              id={optionId(index)}
              active={activeIndex === index}
              onHover={() => setActiveIndex(index)}
            />
          ))}
          {fileList.map((file, index) => (
            <SearchBarItem
              type="file"
              file={file}
              folderClick={folderClick}
              fileClick={fileClick}
              key={file._id}
              id={optionId(folderList.length + index)}
              active={activeIndex === folderList.length + index}
              onHover={() => setActiveIndex(folderList.length + index)}
            />
          ))}
          <button
            type="submit"
            className="drive-search__all"
            tabIndex={-1}
          >
            <Icon name="search" size={20} />
            <span>
              See all results for “{searchText || debouncedSearchText}”
            </span>
          </button>
        </div>
      )}

      <Menu {...scopeMenu.props} placement="bottom-end" aria-label="Search options">
        <MenuLabel>Search in</MenuLabel>
        <MenuItem
          checked={scope === "drive"}
          onSelect={() => runSearch(searchText, "drive")}
        >
          myDrive
        </MenuItem>
        <MenuItem
          checked={scope === "media"}
          onSelect={() => runSearch(searchText, "media")}
        >
          Media
        </MenuItem>
        <MenuItem
          checked={scope === "trash"}
          onSelect={() => runSearch(searchText, "trash")}
        >
          Trash
        </MenuItem>
      </Menu>
    </form>
  );
});

export default SearchBar;
