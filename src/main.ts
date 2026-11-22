import { createApp } from 'vue'
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import './style.css'
import App from './App.vue'
import { hostTool, type Tool } from './lib/host'

const MockHome = () => import('./pages/mock/MockHome.vue')
const MockEditor = () => import('./pages/mock/MockEditor.vue')
const HookHome = () => import('./pages/hook/HookHome.vue')
const HookInspector = () => import('./pages/hook/HookInspector.vue')

const tool = (t: Tool | null) => ({ tool: t })

const routes: RouteRecordRaw[] = []
if (hostTool === 'mock') {
  routes.push(
    { path: '/', component: MockHome, meta: tool('mock') },
    { path: '/:id([a-z0-9]{10})', component: MockEditor, meta: tool('mock') },
  )
} else if (hostTool === 'hook') {
  routes.push(
    { path: '/', component: HookHome, meta: tool('hook') },
    { path: '/:id([a-z0-9]{12})', component: HookInspector, meta: tool('hook') },
  )
} else {
  routes.push({ path: '/', component: () => import('./pages/Landing.vue'), meta: tool(null) })
}
routes.push(
  { path: '/mock', component: MockHome, meta: tool('mock') },
  { path: '/mock/:id([a-z0-9]{10})', component: MockEditor, meta: tool('mock') },
  { path: '/hook', component: HookHome, meta: tool('hook') },
  { path: '/hook/:id([a-z0-9]{12})', component: HookInspector, meta: tool('hook') },
  { path: '/:pathMatch(.*)*', redirect: '/' },
)

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: (to, from) => (to.path === from.path ? undefined : { top: 0 }),
})

const TITLES: Record<string, string> = {
  mock: 'API Mock Server · baniamin.com',
  hook: 'Webhook Inspector · baniamin.com',
}
router.afterEach((to) => {
  document.title = TITLES[(to.meta.tool as string) ?? ''] ?? 'Endpoints · Mock APIs & inspect webhooks'
})

createApp(App).use(router).mount('#app')
