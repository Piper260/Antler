// Artist Search's page markup.
// Mixed into ArtistSearchTool (see utils/mixMethods.js).
export default class ArtistSearchTemplate {
  getTemplate() {
    return `
      <div class="tool-container artist-search-tool">
        <!-- Tool Content -->
        <div class="tool-content">
          <!-- Input Section -->
          <div class="input-section">
            <div class="form-group">
              <div class="input-with-button">
                <div class="search-input-wrapper">
                  <input 
                    type="text" 
                    class="form-input" 
                    id="artist-input" 
                    aria-label="Artist or character"
                    placeholder="Start typing artist name (e.g., narse, dragon...)"
                    autocomplete="off"
                  >
                  <div class="input-icons">
                    <div class="input-spinner" id="input-spinner" style="display: none;">
                      <i class="fas fa-spinner fa-spin"></i>
                    </div>
                    <button class="clear-input-btn" id="clear-input-btn" style="display: none;" title="Clear">
                      <i class="fas fa-times"></i>
                    </button>
                    <button class="search-icon-btn" id="search-btn" title="Search">
                      <i class="fas fa-search"></i>
                    </button>
                  </div>
                  <!-- Suggestions Dropdown -->
                  <div class="suggestions-dropdown" id="suggestions-dropdown" style="display: none;">
                    <!-- Suggestions will be populated here -->
                  </div>
                </div>
                <div class="search-mode-container">
                  <span class="mode-label active" id="label-artist">Artist</span>
                  <label class="toggle-switch">
                    <input type="checkbox" id="mode-toggle-input" aria-label="Search characters">
                    <span class="slider"></span>
                  </label>
                  <span class="mode-label" id="label-character">Character</span>
                </div>
              </div>
              
            </div>
            
          </div>

          <!-- The artist, and a tab per site (artistTabs.js) -->
          <div class="artist-header" id="artist-header" style="display: none;">
            <h3 id="artist-name-display"></h3>
            <span class="artist-folder-text" id="artist-folder-text"></span>
            <button class="btn btn-sm btn-secondary" id="change-artist-btn">Change</button>
            <button class="btn btn-sm btn-secondary artist-open-folder" id="open-folder-btn" title="Open this dataset's folder">Open folder</button>
          </div>
          <div class="site-tabs" id="site-tabs" role="tablist" aria-label="Sites"></div>
          <div class="artist-question" id="artist-question" style="display: none;"></div>
          <!-- Work of theirs in a folder named after a handle (folderMerge.js) -->
          <div class="folder-offer" id="folder-offer" style="display: none;"></div>

          <!-- Results Section -->
          <div class="results-section" id="results-section" style="display: none;">
            <!-- Loading State -->
            <div class="loading-state" id="loading-state" style="display: none;">
              <div class="loading-spinner"></div>
              <p id="loading-text">Searching for posts...</p>
            </div>

            <!-- Which account is theirs? (artistTabs.js) -->
            <div class="account-panel" id="account-panel" style="display: none;"></div>

            <!-- Posts Grid -->
            <div class="posts-grid" id="posts-grid" style="display: none;">
              <!-- Posts Header -->
              <div class="posts-header">
                <div class="posts-toolbar">
                  <!-- Drawn by labels.js -->
                  <div class="label-filters" id="label-filters" role="group" aria-label="Show"></div>
                  <button class="btn btn-sm btn-primary" id="review-btn" style="display: none;" title="Compare the uncertain pairs one by one">Compare one by one</button>
                  <span class="comparing-text" id="comparing-text"></span>

                  <div class="toolbar-actions">
                    <div class="toolbar-menu-wrap">
                      <button class="btn btn-sm btn-secondary" id="select-menu-btn" aria-expanded="false" aria-controls="select-menu">Select</button>
                      <div class="toolbar-menu" id="select-menu" hidden>
                        <button type="button" class="toolbar-menu-item" data-select="wanted" title="Everything worth downloading">New and larger <span></span></button>
                        <button type="button" class="toolbar-menu-item" data-select="shown">All shown <span></span></button>
                        <button type="button" class="toolbar-menu-item" data-select="elsewhere" title="Pictures from the other sites that e621 doesn't have">Not on e621 <span></span></button>
                        <button type="button" class="toolbar-menu-item" data-select="invert">Invert</button>
                        <div class="toolbar-menu-row">
                          <label for="top-n-input">Best for training</label>
                          <input type="number" class="posts-filter-control posts-filter-top" id="top-n-input" value="50" min="1">
                          <button type="button" class="btn btn-sm btn-secondary" data-select="top">Select</button>
                        </div>
                      </div>
                    </div>
                    <select class="posts-filter-control" id="sort-filter" aria-label="Sort">
                      <option value="training">Sort: Best for training</option>
                      <option value="id">Sort: Newest</option>
                      <option value="score">Sort: Score</option>
                      <option value="favcount">Sort: Favs</option>
                      <option value="random">Sort: Random</option>
                    </select>
                    <div class="toolbar-menu-wrap">
                      <button class="btn btn-sm btn-secondary" id="filters-menu-btn" aria-expanded="false" aria-controls="filters-menu">Filters</button>
                      <div class="toolbar-menu toolbar-menu-form" id="filters-menu" hidden>
                        <label for="rating-filter">Rating</label>
                        <select class="posts-filter-control" id="rating-filter">
                          <option value="">All</option>
                          <option value="safe">Safe</option>
                          <option value="questionable">Questionable</option>
                          <option value="explicit">Explicit</option>
                        </select>
                        <label for="min-score-filter">Minimum score</label>
                        <input type="number" class="posts-filter-control" id="min-score-filter" min="0">
                        <label for="tag-filter-input">Tags</label>
                        <div class="posts-filter-tag-wrap">
                          <input type="text" class="posts-filter-control" id="tag-filter-input" placeholder="Refine by tags" autocomplete="off">
                          <button class="clear-input-btn" id="clear-tag-filter-btn" style="display: none;" title="Clear tags">
                            <i class="fas fa-times"></i>
                          </button>
                        </div>
                        <button class="btn btn-sm btn-primary" id="apply-filters-btn">Apply</button>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- What each site gave the All sites tab (allSites.js) -->
                <div class="posts-upgrade-bar" id="all-sites-bar" style="display: none;">
                  <div class="site-counts" id="all-sites-text"></div>
                  <button class="btn btn-sm btn-secondary" id="all-sites-again-btn" title="Read every site again">Check again</button>
                </div>

                <div class="posts-upgrade-bar x-index-bar" id="x-index-bar" style="display: none;">
                  <span class="posts-upgrade-text" id="x-index-text"></span>
                  <button class="btn btn-sm btn-secondary" id="x-index-stop-btn" title="Stop indexing. What was found is kept, and searching again continues from there.">Stop</button>
                  <div class="progress-bar-container x-index-track" id="x-index-track"><div class="progress-bar" id="x-index-fill"></div></div>
                </div>
              </div>
              
              <!-- Posts Container - Simplified -->
              <div class="posts-container" id="posts-container">
                <!-- Posts will be rendered here -->
              </div>

              <p class="no-label-posts" id="no-label-posts" style="display: none;"></p>

              <!-- Load More Section -->
              <div class="load-more-section" id="load-more-section" style="display: none;">
                  <button id="load-more-btn" class="btn btn-sm load-more-btn-ghost">
                    <span id="load-more-text">Load More</span>
                  </button>
              </div>

              <!-- Loading More State -->
              <div class="loading-more-state" id="loading-more-state" style="display: none;">
                <div class="loading-spinner"></div>
                <p>Loading more posts...</p>
              </div>

              <!-- No More Posts Message -->
              <div class="no-more-posts" id="no-more-posts" style="display: none;">
                <p><i class="fas fa-check"></i> All posts loaded</p>
              </div>

              <!-- What to do with the selection; shown while there is one -->
              <div class="posts-download-bar" id="download-bar" style="display: none;">
                <span class="posts-selected-text" id="selected-count-text"></span>
                <button class="btn btn-sm btn-ghost" id="deselect-all-btn">Clear selection</button>
                <div class="download-bar-actions">
                  <select class="posts-filter-control" id="bulk-category-select" style="display: none;" title="Category folder to apply to selected posts">
                    <option value="">Category: (root)</option>
                  </select>
                  <button class="btn btn-sm btn-secondary" id="apply-category-btn" style="display: none;" title="Assign the chosen category to all selected posts">Set category</button>
                  <label class="form-checkbox posts-tags-only" title="Only write the .txt tag files; images already on disk are not downloaded again">
                    <input type="checkbox" id="tags-only-toggle"> Tags only
                  </label>
                  <button class="btn btn-sm btn-primary" id="download-selected-btn">
                    <i class="fas fa-download"></i> <span id="download-selected-text">Download</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Error State -->
            <div class="error-state" id="error-state" style="display: none;">
              <div class="error-content">
                <i class="fas fa-exclamation-triangle error-icon"></i>
                <h4 id="error-title">Error Loading Posts</h4>
                <p id="error-message">An error occurred while searching for posts.</p>
                <div class="error-actions">
                  <button class="btn btn-primary" id="remove-filters-btn" style="display: none;">Remove filters</button>
                  <button class="btn btn-secondary" id="retry-btn">
                    <i class="fas fa-redo"></i>
                    Retry
                  </button>
                  <button class="btn btn-secondary" id="clear-error-btn">
                    <i class="fas fa-times"></i>
                    Clear
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }
}
