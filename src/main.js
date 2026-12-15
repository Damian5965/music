import './styles/main.css';
import { mountStudio } from './ui/app.js';

const root = document.getElementById('app');
if (root) {
  mountStudio(root);
}
