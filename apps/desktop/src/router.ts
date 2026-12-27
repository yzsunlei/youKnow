import { createRouter, createWebHashHistory } from 'vue-router';
import WorkbenchView from './views/WorkbenchView.vue';
import SourceView from './views/SourceView.vue';
import NotesView from './views/NotesView.vue';
import ArtifactsView from './views/ArtifactsView.vue';
import WikiView from './views/WikiView.vue';
import AgentsView from './views/AgentsView.vue';
import AdvancedView from './views/AdvancedView.vue';
import SettingsView from './views/SettingsView.vue';
import NotEnabledView from './views/NotEnabledView.vue';

/** 未开放期次视图统一走「尚未启用」，不抛未捕获异常。 */
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: WorkbenchView },
    { path: '/source', component: SourceView },
    { path: '/notes', component: NotesView },
    { path: '/artifacts', component: ArtifactsView },
    { path: '/wiki', component: WikiView },
    { path: '/agents', component: AgentsView },
    { path: '/advanced', component: AdvancedView },
    { path: '/settings', component: SettingsView },
    { path: '/:pathMatch(.*)*', component: NotEnabledView },
  ],
});
