import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import CreatureViewer from './lib/CreatureViewer.svelte';

const isViewer = new URLSearchParams(window.location.search).has('viewer');

const app = mount(isViewer ? CreatureViewer : App, {
  target: document.getElementById('app')!,
});

export default app;
