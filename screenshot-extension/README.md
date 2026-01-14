# Image Downloader - Chrome Extension

A powerful Chrome extension for batch downloading images from any webpage. Features include format/size filtering, gallery preview, and customizable download settings.

## Features

- **Smart Image Detection**: Scans pages for images in `<img>` tags, CSS backgrounds, srcset, picture elements, lazy-loaded images, and more
- **Format Filtering**: Filter by JPG, PNG, GIF, WebP formats
- **Size Filtering**: Filter by file size (small/medium/large) and minimum dimensions
- **Gallery View**: Browse all found images in a full-screen gallery with zoom preview
- **Batch Download**: Download all or selected images with a single click
- **Custom Naming**: Choose from original names, sequential, timestamp, or domain-based patterns
- **Progress Tracking**: Real-time download progress with cancel option

## Installation

### From Source (Developer Mode)

1. **Download or clone this repository**

   ```bash
   git clone <repository-url>
   # or download and extract the ZIP file
   ```

2. **Open Chrome Extensions page**
   - Navigate to `chrome://extensions/` in your browser
   - Or go to Menu (three dots) > Extensions > Manage Extensions

3. **Enable Developer Mode**
   - Toggle the "Developer mode" switch in the top-right corner

4. **Load the extension**
   - Click "Load unpacked" button
   - Navigate to the `screenshot-extension` folder and select it

5. **Pin the extension (optional)**
   - Click the puzzle piece icon in Chrome toolbar
   - Find "Image Downloader" and click the pin icon

### From ZIP Distribution

1. Extract `image-downloader.zip` to a folder on your computer
2. Follow steps 2-5 above, selecting the extracted folder

## Usage

### Basic Usage

1. Navigate to any webpage with images
2. Click the Image Downloader extension icon in your toolbar
3. The extension will auto-scan the page for images
4. Use filters to narrow down results (format, size, dimensions)
5. Click "Download All" or select specific images first

### Gallery View

- Click "Gallery" button to open full-screen image browser
- Use checkbox to select/deselect images
- Click zoom icon or double-click to preview full-size
- Navigate between images with arrow keys
- Press Space to toggle selection

### Settings

Access settings via the gear icon:

- **Download Folder**: Subfolder in your Downloads directory
- **Naming Pattern**: How files are named
  - Original: Keep original filename
  - Sequential: `image_0001.jpg`, `image_0002.jpg`...
  - Timestamp: `image_1705123456789_0001.jpg`
  - Domain + Timestamp: `example_1705123456789_0001.jpg`
- **Minimum File Size**: Skip images smaller than threshold
- **Download Delay**: Time between batch downloads (prevents rate limiting)
- **Auto-scan**: Automatically scan page when popup opens

## Supported Image Sources

The extension detects images from:

- Standard `<img>` elements
- `srcset` attributes (responsive images)
- `<picture>` and `<source>` elements
- CSS `background-image` properties
- Lazy-loading data attributes (`data-src`, `data-lazy`, etc.)
- Video poster images
- SVG `<image>` elements
- Open Graph and Twitter Card meta tags
- Favicon and preloaded images
- Direct image links

## Keyboard Shortcuts

### In Gallery View

- `Escape`: Close gallery
- Arrow keys: Navigate between images (in preview)
- `Space`: Toggle image selection (in preview)

### In Preview Modal

- `Escape`: Close preview
- `Left/Right Arrow`: Navigate to previous/next image
- `Space`: Toggle selection

## Permissions

This extension requires the following permissions:

- `activeTab`: Access content of the current tab when clicked
- `downloads`: Save images to your downloads folder
- `storage`: Save your preferences
- `notifications`: Show download completion notifications

## Troubleshooting

### Images not detected

- Some images may be loaded dynamically after the initial scan. Wait for the page to fully load and click "Scan Page" again.
- CORS restrictions may prevent detection of some cross-origin images.

### Downloads failing

- Check that Chrome has permission to access your Downloads folder
- Some websites may block direct image downloads; try right-clicking and "Save Image As" instead
- Reduce download delay if downloads are timing out

### Extension not working on certain pages

- Chrome extensions cannot run on `chrome://` pages or the Chrome Web Store
- Some sites may have strict Content Security Policies that limit extension functionality

## Development

### Project Structure

```
screenshot-extension/
├── manifest.json        # Extension configuration
├── popup/
│   ├── popup.html      # Main popup interface
│   ├── popup.css       # Styles
│   └── popup.js        # UI logic
├── src/
│   ├── background.js   # Service worker for downloads
│   ├── content.js      # Page scanner
│   └── settings.js     # Settings management
└── icons/
    ├── icon16.png      # Toolbar icon
    ├── icon32.png      # Windows
    ├── icon48.png      # Extensions page
    └── icon128.png     # Chrome Web Store
```

### Building for Distribution

1. Ensure all icons are present in the `icons/` folder
2. Create a ZIP file containing all extension files:
   ```bash
   zip -r image-downloader.zip screenshot-extension/ -x "*.git*"
   ```

## Version History

### 1.0.0

- Initial release
- Image scanning with multiple source detection
- Format and size filtering
- Gallery view with preview
- Batch downloading with progress
- Customizable settings

## License

MIT License - feel free to modify and distribute.

## Contributing

Contributions welcome! Please open an issue or pull request.
