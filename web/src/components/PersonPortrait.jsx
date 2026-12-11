import { useState } from "react";
import { initials } from "../lib/people.js";

export default function PersonPortrait({ person }) {
  const [unavailable, setUnavailable] = useState(null);
  const photo = person?.photo;
  const visible = photo && photo !== unavailable &&
    /^(?:https?:\/\/|\/(?!\/)|data:image\/(?:jpeg|png|webp);base64,)/i.test(photo);
  return (
    <span className="person-portrait" aria-hidden="true">
      {visible ? <img src={photo} alt="" referrerPolicy="no-referrer" onError={() => setUnavailable(photo)} /> : initials(person)}
    </span>
  );
}
