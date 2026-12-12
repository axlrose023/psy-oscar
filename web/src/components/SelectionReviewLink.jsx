import { Link } from "react-router-dom";

export default function SelectionReviewLink({ user }) {
  return user?.can_review_selection ? (
    <Link className="btn ghost" to="/selection?review=mine">
      Повторне ППВ · на контролі
    </Link>
  ) : null;
}
