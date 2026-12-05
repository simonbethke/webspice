import { Component, h } from '@stencil/core';

/**
 * App root element: hosts the schematic viewer.
 */
@Component({
  tag: 'app-root',
})
export class AppRoot {
  render() {
    return <schematic-viewer></schematic-viewer>;
  }
}
