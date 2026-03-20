<template>
  <div v-if="loading" class="flex justify-center items-center h-64">
    <div class="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-indigo-600"></div>
  </div>

  <div v-else-if="project" class="space-y-8 animate-fade-in-up py-4">
    <header>
      <h1 class="text-3xl font-bold text-slate-900 mb-2">Project Settings</h1>
      <p class="text-slate-500">Manage your course configuration and visibility</p>
    </header>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-8">
      <div class="lg:col-span-2 space-y-6">
        <div class="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-6">
          <h3 class="text-lg font-bold text-slate-800">Basic Information</h3>
          
          <div class="space-y-4">
            <div>
              <label class="block text-sm font-semibold text-slate-700 mb-2">Course Title</label>
              <input 
                v-model="project.title"
                type="text" 
                class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
              />
            </div>
            
            <div>
              <label class="block text-sm font-semibold text-slate-700 mb-2">Description</label>
              <textarea 
                v-model="project.description"
                rows="4"
                class="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
              ></textarea>
            </div>
          </div>
        </div>

        <div class="bg-rose-50 p-6 rounded-3xl border border-rose-100 space-y-4">
          <h3 class="text-lg font-bold text-rose-800">Danger Zone</h3>
          <p class="text-sm text-rose-600/80">Once you delete a project, there is no going back. Please be certain.</p>
          <button class="px-5 py-2.5 bg-rose-600 text-white rounded-xl font-bold hover:bg-rose-700 transition-colors">
            Delete Project
          </button>
        </div>
      </div>

      <div class="space-y-6">
        <div class="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-6">
          <h3 class="text-lg font-bold text-slate-800">Course Image</h3>
          <div class="aspect-video rounded-2xl overflow-hidden bg-slate-100 mb-4">
            <img :src="project.imageUrl" class="w-full h-full object-cover" />
          </div>
          <button class="w-full py-2.5 text-xs font-bold text-indigo-600 border border-indigo-100 rounded-xl hover:bg-indigo-50 transition-colors">
            Change Image
          </button>
        </div>

        <div class="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-4">
          <h3 class="text-lg font-bold text-slate-800">Visibility</h3>
          <div class="flex items-center justify-between p-3 rounded-xl bg-slate-50">
            <span class="text-sm font-medium text-slate-700">Public Access</span>
            <div class="w-10 h-5 bg-indigo-600 rounded-full relative">
              <div class="absolute right-1 top-1 w-3 h-3 bg-white rounded-full"></div>
            </div>
          </div>
        </div>
        
        <button class="w-full py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-100">
          Save Changes
        </button>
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
const project = ref(null);
const loading = ref(true);

onMounted(async () => {
  project.value = await courseService.getProjectById(projectId);
  loading.value = false;
});
</script>
