const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 1.12;

export class MapViewport {
  constructor(boardEl, canvas) {
    this.boardEl = boardEl;
    this.canvas = canvas;
    this.zoom = 0.5;
    this.panning = false;
    this.panStart = null;
    this.onZoomChange = null;

    this.applyZoom();
    this.bindEvents();
  }

  clampZoom(value) {
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
  }

  applyZoom() {
    const w = this.canvas.width * this.zoom;
    const h = this.canvas.height * this.zoom;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    if (this.onZoomChange) this.onZoomChange(this.zoom);
  }

  setZoom(nextZoom, anchorEvent = null) {
    const newZoom = this.clampZoom(nextZoom);
    if (anchorEvent) {
      const canvasRect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvas.width / canvasRect.width;
      const scaleY = this.canvas.height / canvasRect.height;
      const canvasX = (anchorEvent.clientX - canvasRect.left) * scaleX;
      const canvasY = (anchorEvent.clientY - canvasRect.top) * scaleY;
      const oldDisplayX = canvasX * this.zoom;
      const oldDisplayY = canvasY * this.zoom;
      this.zoom = newZoom;
      this.applyZoom();
      const newDisplayX = canvasX * this.zoom;
      const newDisplayY = canvasY * this.zoom;
      this.boardEl.scrollLeft += newDisplayX - oldDisplayX;
      this.boardEl.scrollTop += newDisplayY - oldDisplayY;
      return;
    }
    this.zoom = newZoom;
    this.applyZoom();
  }

  zoomIn(anchorEvent = null) {
    this.setZoom(this.zoom * ZOOM_STEP, anchorEvent);
  }

  zoomOut(anchorEvent = null) {
    this.setZoom(this.zoom / ZOOM_STEP, anchorEvent);
  }

  fitToView() {
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!w || !h) return;
    const zw = (this.boardEl.clientWidth - 32) / w;
    const zh = (this.boardEl.clientHeight - 32) / h;
    this.setZoom(Math.min(zw, zh, 1));
    this.boardEl.scrollLeft = 0;
    this.boardEl.scrollTop = 0;
  }

  resetZoom() {
    this.setZoom(1);
  }

  scrollToCanvasPoint(canvasX, canvasY, pad = 48) {
    this.boardEl.scrollLeft = Math.max(
      0,
      canvasX * this.zoom - this.boardEl.clientWidth / 2 + pad,
    );
    this.boardEl.scrollTop = Math.max(
      0,
      canvasY * this.zoom - this.boardEl.clientHeight / 2 + pad,
    );
  }

  getViewRect() {
    return {
      scrollLeft: this.boardEl.scrollLeft,
      scrollTop: this.boardEl.scrollTop,
      viewW: this.boardEl.clientWidth,
      viewH: this.boardEl.clientHeight,
      zoom: this.zoom,
      canvasW: this.canvas.width,
      canvasH: this.canvas.height,
    };
  }

  bindEvents() {
    this.boardEl.addEventListener(
      'wheel',
      (e) => {
        if (!this.canvas.width) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
        this.setZoom(this.zoom * factor, e);
      },
      { passive: false },
    );

    this.boardEl.addEventListener('mousedown', (e) => {
      if (e.button !== 1 && e.button !== 2) return;
      e.preventDefault();
      this.panning = true;
      this.panStart = {
        x: e.clientX,
        y: e.clientY,
        sl: this.boardEl.scrollLeft,
        st: this.boardEl.scrollTop,
      };
      this.boardEl.classList.add('is-panning');
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.panning || !this.panStart) return;
      const dx = e.clientX - this.panStart.x;
      const dy = e.clientY - this.panStart.y;
      this.boardEl.scrollLeft = this.panStart.sl - dx;
      this.boardEl.scrollTop = this.panStart.st - dy;
    });

    window.addEventListener('mouseup', () => {
      if (!this.panning) return;
      this.panning = false;
      this.panStart = null;
      this.boardEl.classList.remove('is-panning');
    });

    this.boardEl.addEventListener('contextmenu', (e) => {
      if (e.target === this.canvas || this.canvas.contains(e.target)) {
        e.preventDefault();
      }
    });
  }
}
