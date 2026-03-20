<template>
  <div class="space-y-8 py-4 animate-fade-in-up">
    <header class="flex flex-col md:flex-row md:items-center justify-between gap-6">
      <div>
        <h1 class="text-3xl font-bold text-slate-900 mb-2">My Learning Paths</h1>
        <p class="text-slate-500">You have 4 active courses in your workspace</p>
      </div>
      <div class="flex items-center space-x-3">
        <button class="px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-100 flex items-center">
          <i class="pi pi-plus mr-2 text-sm"></i> Create New
        </button>
      </div>
    </header>

    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-6">
      <div
        v-for="project in projects"
        :key="project.id"
        class="bg-white rounded-3xl overflow-hidden border border-slate-100 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group cursor-pointer"
        @click="$router.push(`/projects/${project.id}`)"
      >
        <div class="h-48 overflow-hidden relative">
          <img :src="project.imageUrl" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
          <div class="absolute top-4 left-4 bg-white/90 backdrop-blur px-3 py-1 rounded-full text-[10px] font-bold text-slate-700 uppercase tracking-wider">
            {{ project.category }}
          </div>
          <div class="absolute inset-0 bg-gradient-to-t from-black/20 to-transparent"></div>
        </div>
        
        <div class="p-6">
          <div class="flex justify-between items-start mb-4">
            <h3 class="text-xl font-bold text-slate-800 group-hover:text-indigo-600 transition-colors">{{ project.title }}</h3>
            <CircularProgress :percentage="project.progress" :size="36" :strokeWidth="4" />
          </div>
          <p class="text-slate-500 text-sm mb-6 line-clamp-2">{{ project.description }}</p>
          
          <div class="flex items-center justify-between pt-4 border-t border-slate-50">
            <div class="flex items-center text-slate-400 text-xs gap-3">
              <span class="flex items-center"><i class="pi pi-book mr-1.5"></i> {{ project.lessonsCount }} Lessons</span>
              <span class="flex items-center"><i class="pi pi-users mr-1.5"></i> {{ project.studentsCount }}</span>
            </div>
            <div class="text-xs font-semibold text-slate-400">
              Access: {{ project.lastAccessed }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import courseService from "../services/courseService";
import CircularProgress from "../components/common/CircularProgress.vue";

const projects = ref([]);

onMounted(async () => {
  projects.value = await courseService.getProjects();
});
</script>
