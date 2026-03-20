<template>
  <div v-if="loading" class="flex justify-center items-center h-64">
    <div class="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-indigo-600"></div>
  </div>

  <div v-else-if="lesson" class="space-y-6 py-4 animate-fade-in-up">
    <!-- Header -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div class="flex items-center space-x-4">
        <router-link
          :to="`/projects/${projectId}/lessons`"
          class="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 transition-colors"
        >
          <i class="pi pi-arrow-left"></i>
        </router-link>
        <div>
          <h1 class="text-2xl font-bold text-slate-900">{{ lesson.title }}</h1>
          <p class="text-slate-500 text-sm flex items-center">
            <i class="pi pi-calendar mr-2"></i> Module 1 • Lesson {{ lesson.id }}
          </p>
        </div>
      </div>
      <div class="flex items-center space-x-3">
        <button
          @click="toggleComplete"
          class="px-5 py-2.5 rounded-xl font-bold transition-all flex items-center"
          :class="lesson.isCompleted ? 'bg-emerald-100 text-emerald-600' : 'bg-indigo-600 text-white shadow-lg shadow-indigo-100'"
        >
          <i :class="[lesson.isCompleted ? 'pi pi-check-circle' : 'pi pi-check', 'mr-2']"></i>
          {{ lesson.isCompleted ? 'Completed' : 'Mark as Done' }}
        </button>
      </div>
    </div>

    <!-- Main Player / Content -->
    <div class="grid grid-cols-1 lg:grid-cols-4 gap-8">
      <div class="lg:col-span-3 space-y-6">
        <div class="aspect-video bg-slate-900 rounded-3xl overflow-hidden relative group">
          <div class="absolute inset-0 flex items-center justify-center">
            <button class="w-16 h-16 rounded-full bg-indigo-600/90 text-white flex items-center justify-center pl-1 hover:scale-110 transition-transform">
              <i class="pi pi-play text-2xl"></i>
            </button>
          </div>
          <div class="absolute bottom-6 left-6 right-6 flex items-center justify-between text-white/70 text-sm">
            <div class="flex items-center space-x-4">
              <i class="pi pi-volume-up cursor-pointer"></i>
              <span>00:00 / 15:42</span>
            </div>
            <i class="pi pi-expand cursor-pointer"></i>
          </div>
        </div>

        <div class="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm text-slate-600 leading-relaxed">
          <h3 class="text-xl font-bold mb-4 text-slate-800">Lesson Overview</h3>
          <p class="mb-4">
            {{ lesson.content || 'This lesson focuses on the core methodologies used in modern project management.' }}
          </p>
          <div class="mt-8 p-4 bg-indigo-50 rounded-2xl border border-indigo-100/50 flex items-start space-x-3">
            <i class="pi pi-info-circle text-indigo-500 mt-1"></i>
            <p class="text-sm text-indigo-900 font-medium">
              See the sidebar for resources.
            </p>
          </div>
        </div>
      </div>

      <div class="space-y-6">
        <div class="bg-slate-900 rounded-3xl p-6 text-white">
          <h3 class="font-bold mb-4 flex items-center">
            <i class="pi pi-paperclip mr-2 text-indigo-400"></i> Resources
          </h3>
          <div class="space-y-3">
            <div v-for="i in 3" :key="i" class="flex items-center justify-between p-3 rounded-xl bg-white/5 hover:bg-white/10 transition-colors cursor-pointer group">
              <div class="flex items-center space-x-3 text-slate-300">
                <i class="pi pi-file-pdf text-rose-400"></i>
                <span class="text-xs font-medium">Guide_Part_{{ i }}.pdf</span>
              </div>
              <i class="pi pi-download text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"></i>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import { useRoute } from "vue-router";
import courseService from "../services/courseService";

const route = useRoute();
const projectId = route.params.projectId;
const lessonId = route.params.lessonId;
const lesson = ref(null);
const loading = ref(true);

onMounted(async () => {
  lesson.value = await courseService.getLessonById(projectId, lessonId);
  loading.value = false;
});

function toggleComplete() {
  lesson.value.isCompleted = !lesson.value.isCompleted;
}
</script>
