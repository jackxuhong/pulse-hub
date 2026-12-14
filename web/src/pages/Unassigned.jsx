import { useLoad, Loading } from '../components/ui.jsx';
import WorkoutList from '../components/WorkoutList.jsx';

export default function Unassigned() {
  const w = useLoad('/workouts?profile=none&limit=500');
  return (
    <>
      <a className="back" href="#/">← People</a>
      <h1>Unassigned workouts</h1>
      <p className="muted">These came from a device for a person the hub doesn't know. Open one and, in admin mode, choose who it belongs to.</p>
      <Loading state={w}>{(d) => <WorkoutList workouts={d.workouts} showPerson />}</Loading>
    </>
  );
}
